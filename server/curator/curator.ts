import type { ExperimentMode } from '../api-types.js';
import type { Repo, RoundTrackInput, Thread } from '../db/repo.js';
import { assignVariant } from '../experiment.js';
import type { LeadsResult } from '../leads/leads.js';
import { completeJson, type ChatMessage, type LLMProvider } from '../llm/index.js';
import { JsonResponseError } from '../llm/json.js';
import { LLMError } from '../llm/types.js';
import { canReadLibrary, flagLibraryTracks } from '../spotify/libraryFlags.js';
import { normalize, searchTrack, trackKey } from '../spotify/match.js';
import { SpotifyError, type SpotifyApi, type SpotifyTrack } from '../spotify/types.js';
import { label, threadContext } from './context.js';
import { growPrompt, replacementPrompt, roundPrompt, seedPrompt, SYSTEM_PROMPT } from './prompts.js';
import {
  GrowResponseSchema,
  ReplacementResponseSchema,
  RoundResponseSchema,
  SeedResponseSchema,
  type BranchIdea,
  type TrackPick,
} from './schemas.js';

export interface CuratorDeps {
  repo: Repo;
  llm: LLMProvider;
  spotifyFor(userId: number): SpotifyApi;
  roundSize: number;
  seedSize: number;
  log?: (message: string) => void;
  /** Leads A/B test; omit to run without one (new threads get no group). */
  experimentMode?: ExperimentMode;
  /** Looks up real-world connections for threads in the "leads" group. */
  leadsFor?: (thread: Thread) => Promise<LeadsResult>;
}

interface PickStats {
  candidates: number;
  notFound: number;
  duplicates: number;
  alreadyLiked: number;
}

/** Per-round state for checking picks against the listener's Liked Songs. */
interface LibraryCheck {
  enabled: boolean;
  /** Picks found already liked, to record as known likes. */
  found: Array<{ track: SpotifyTrack; direction: string | null }>;
}

/** An error whose message is fit to show the listener. */
export class CuratorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CuratorError';
  }
}

export function friendlyError(err: unknown): string {
  if (err instanceof CuratorError) return err.message;
  if (err instanceof JsonResponseError) return "The AI's reply couldn't be read. Try again.";
  if (err instanceof LLMError) return `The AI provider failed: ${err.message.slice(0, 200)}`;
  if (err instanceof SpotifyError) return `Spotify: ${err.message.slice(0, 200)}`;
  return err instanceof Error ? err.message.slice(0, 200) : 'Something went wrong';
}

interface Exclusions {
  ids: Set<string>;
  keys: Set<string>;
}

const SEARCH_CONCURRENCY = 4;
const REPLACEMENT_ROUNDS = 2;

/**
 * The agent. Builds rounds (ask the model for picks, check each one exists on
 * Spotify, ask for replacements for misses, then write a playlist) and grows
 * a seed into threads from where the likes cluster.
 */
export class Curator {
  constructor(private readonly deps: CuratorDeps) {}

  private log(message: string) {
    (this.deps.log ?? console.log)(`[curator] ${message}`);
  }

  async buildRound(roundId: number): Promise<void> {
    const { repo, llm } = this.deps;
    const round = repo.getRound(roundId);
    if (!round || round.status === 'ready') return;
    const thread = repo.getThread(round.threadId);
    if (!thread) return;
    const started = Date.now();
    const stats: PickStats = { candidates: 0, notFound: 0, duplicates: 0, alreadyLiked: 0 };
    let leadsCount: number | null = null;
    const saveStats = () =>
      repo.saveRoundStats(roundId, { leadsCount, ...stats, buildMs: Date.now() - started });

    try {
      const api = this.deps.spotifyFor(thread.userId);
      repo.setRoundTracks(roundId, []); // a retried round starts clean
      const library: LibraryCheck = { enabled: canReadLibrary(repo, thread.userId), found: [] };
      if (library.enabled) await this.flagPath(api, thread);
      const exclude = repo.suggestedSet(thread.userId);
      const isSeed = round.mode === 'seed';
      const size = isSeed ? this.deps.seedSize : this.deps.roundSize;

      let firstMessage: string;
      let picks: TrackPick[];
      let summary = '';
      let branches: BranchIdea[] = [];
      let rawReply: string;

      if (round.mode === 'seed') {
        firstMessage = seedPrompt(thread.prompt ?? thread.name, size);
        const res = await completeJson(llm, { system: SYSTEM_PROMPT, messages: [{ role: 'user', content: firstMessage }] }, SeedResponseSchema);
        picks = res.tracks;
        summary = res.description;
        rawReply = JSON.stringify(res);
        repo.updateThread(thread.id, { name: res.name, description: res.description });
      } else {
        const context = threadContext(repo, thread);
        const existing = repo.children(thread.id).map((c) => c.name).join(', ');
        let leads = '';
        if (thread.variant === 'leads' && this.deps.leadsFor) {
          try {
            const found = await this.deps.leadsFor(thread);
            leads = found.text;
            leadsCount = found.count;
          } catch (err) {
            this.log(`leads lookup failed for thread ${thread.id}: ${String(err)}`);
            leadsCount = 0;
          }
        }
        firstMessage = roundPrompt(context, round.mode, size, existing, leads);
        const res = await completeJson(llm, { system: SYSTEM_PROMPT, messages: [{ role: 'user', content: firstMessage }] }, RoundResponseSchema);
        picks = res.tracks;
        summary = res.summary;
        branches = round.mode === 'deeper' ? res.branches : [];
        rawReply = JSON.stringify(res);
      }

      const accepted: RoundTrackInput[] = [];
      const rejected: string[] = [];
      await this.verify(api, picks, exclude, accepted, rejected, size, stats, library);

      const conversation: ChatMessage[] = [
        { role: 'user', content: firstMessage },
        { role: 'assistant', content: rawReply },
      ];
      for (let i = 0; i < REPLACEMENT_ROUNDS && accepted.length < size; i++) {
        const need = size - accepted.length;
        const ask = replacementPrompt(rejected, need + 2, isSeed);
        const res = await completeJson(
          llm,
          { system: SYSTEM_PROMPT, messages: [...conversation, { role: 'user', content: ask }] },
          ReplacementResponseSchema,
        );
        conversation.push({ role: 'user', content: ask }, { role: 'assistant', content: JSON.stringify(res) });
        await this.verify(api, res.tracks, exclude, accepted, rejected, size, stats, library);
      }

      for (const k of library.found) repo.addKnownLike(thread.userId, thread.id, roundId, k.track, k.direction);
      if (accepted.length < Math.min(3, size)) {
        throw new CuratorError(`Only ${accepted.length} of the suggested tracks could be found on Spotify. Try again.`);
      }
      const final = accepted.slice(0, size);
      repo.setRoundTracks(roundId, final);

      const fresh = repo.getThread(thread.id)!;
      await this.writePlaylist(api, fresh, roundId, round.number, final);
      repo.updateRound(roundId, { status: 'ready', summary });
      saveStats();
      this.log(
        `round ${roundId} (${fresh.name} R${round.number}${thread.variant ? `, ${thread.variant}` : ''}) ready with ${final.length} tracks; ` +
          `${stats.candidates} checked, ${stats.notFound} not on Spotify, ${stats.duplicates} repeats, ${stats.alreadyLiked} already liked` +
          `${leadsCount !== null ? `; ${leadsCount} leads` : ''}`,
      );

      if (branches.length) this.addBranches(fresh, branches, 'deeper');
    } catch (err) {
      repo.updateRound(roundId, { status: 'failed', error: friendlyError(err) });
      saveStats();
      throw err;
    }
  }

  /** Seed only: turn liked clusters from the seed round(s) into threads. */
  async grow(threadId: number): Promise<void> {
    const { repo, llm } = this.deps;
    const thread = repo.getThread(threadId);
    if (!thread) return;

    if (canReadLibrary(repo, thread.userId)) await this.flagPath(this.deps.spotifyFor(thread.userId), thread);
    const groups = new Map<string, string[]>();
    let likes = 0;
    for (const round of repo.listRounds(thread.id).filter((r) => r.status === 'ready')) {
      for (const row of repo.roundTracks(round.id, thread.userId)) {
        const dir = row.direction ?? 'Other';
        const liked = row.rating === 'up' || (row.inLibrary && !row.rating);
        const mark = liked ? '+' : row.rating === 'down' ? (row.ratingSource === 'skip' ? '~' : '-') : '·';
        if (liked) likes++;
        const note = row.inLibrary ? ' (already in their Liked Songs)' : '';
        groups.set(dir, [...(groups.get(dir) ?? []), `  ${mark} ${label(row)}${note}`]);
      }
    }
    for (const k of repo.knownLikes([thread.id])) {
      const dir = k.direction ?? 'Other';
      likes++;
      groups.set(dir, [...(groups.get(dir) ?? []), `  + ${k.artists[0] ?? ''} — ${k.name} (already in their Liked Songs; left out of the round)`]);
    }
    if (!likes) throw new CuratorError('Like a few tracks first, so there is something to grow from.');

    const reactions = [...groups.entries()].map(([dir, rows]) => `Direction "${dir}":\n${rows.join('\n')}`).join('\n');
    const notes = repo.notesFor(thread);
    const context = [
      `Seed request: "${thread.prompt ?? thread.name}"`,
      notes.length ? `Listener's notes:\n${notes.map((n) => `- "${n.text}"`).join('\n')}` : "Listener's notes: none yet",
    ].join('\n');
    const existing = repo.children(thread.id).map((c) => `${c.name} (${c.status})`).join(', ');

    const res = await completeJson(
      llm,
      { system: SYSTEM_PROMPT, messages: [{ role: 'user', content: growPrompt(context, reactions, existing) }] },
      GrowResponseSchema,
    );
    const created = this.addBranches(thread, res.branches, 'grow');
    if (!created) throw new CuratorError('No clear clusters yet. Like a few more tracks, then try again.');
    this.log(`grew ${created} thread(s) under ${thread.name}`);
  }

  private async verify(
    api: SpotifyApi,
    picks: TrackPick[],
    exclude: Exclusions,
    accepted: RoundTrackInput[],
    rejected: string[],
    size: number,
    stats: PickStats,
    library: LibraryCheck = { enabled: false, found: [] },
  ): Promise<void> {
    const queue = [...picks];
    const matched: RoundTrackInput[] = [];
    const worker = async () => {
      while (queue.length && accepted.length + matched.length < size) {
        const pick = queue.shift()!;
        const name = `${pick.artist} — ${pick.title}`;
        stats.candidates++;
        const { match: found, alternatives } = await searchTrack(api, pick.artist, pick.title);
        if (!found) {
          stats.notFound++;
          const hint = alternatives.length
            ? `; this artist's titles Spotify does have include: ${alternatives.map((a) => `"${a}"`).join(', ')}`
            : '';
          rejected.push(`${name} (not found on Spotify${hint})`);
          continue;
        }
        const key = trackKey(found.artists[0] ?? pick.artist, found.name);
        if (exclude.ids.has(found.id) || exclude.keys.has(key)) {
          stats.duplicates++;
          rejected.push(`${name} (already suggested)`);
          continue;
        }
        exclude.ids.add(found.id);
        exclude.keys.add(key);
        matched.push({ track: found, why: pick.why, direction: pick.direction ?? null });
      }
    };
    await Promise.all(Array.from({ length: SEARCH_CONCURRENCY }, worker));

    // One batched check: picks already in Liked Songs are a good sign, not a discovery.
    let inLibrary: boolean[] = [];
    if (library.enabled && matched.length) {
      try {
        inLibrary = await api.libraryContains(matched.map((m) => m.track.uri));
      } catch (err) {
        library.enabled = false;
        this.log(`Liked Songs check failed, skipping it: ${String(err)}`);
      }
    }
    matched.forEach((m, i) => {
      if (inLibrary[i]) {
        stats.alreadyLiked++;
        library.found.push({ track: m.track, direction: m.direction ?? null });
        rejected.push(
          `${m.track.artists[0] ?? ''} — ${m.track.name} (already in their Liked Songs: a good sign this direction fits, but they know it, so find something they don't)`,
        );
      } else if (accepted.length < size) {
        accepted.push({ ...m, inLibrary: library.enabled ? false : undefined });
      }
    });
  }

  /** Flags already-liked tracks in older rounds along this thread's path. */
  private async flagPath(api: SpotifyApi, thread: Thread): Promise<void> {
    try {
      const n = await flagLibraryTracks(this.deps.repo, api, thread.userId, [thread.id, ...this.deps.repo.ancestors(thread).map((a) => a.id)]);
      if (n) this.log(`flagged ${n} older track(s) already in Liked Songs on ${thread.name}'s path`);
    } catch (err) {
      this.log(`Liked Songs backfill failed: ${String(err)}`);
    }
  }

  private async writePlaylist(api: SpotifyApi, thread: Thread, roundId: number, number: number, tracks: RoundTrackInput[]) {
    const { repo } = this.deps;
    const path = [...repo.ancestors(thread), thread].filter((t) => t.parentId !== null || t.id === thread.id).map((t) => t.name);
    const name = `Clotho · ${path.join(' › ')} · R${number}`;
    const description = `${thread.description} Built by Clotho.`.trim();
    try {
      const playlist = await api.createPlaylist(name, description);
      await api.addTracks(
        playlist.id,
        tracks.map((t) => t.track.uri),
      );
      repo.updateRound(roundId, { playlistId: playlist.id, playlistUri: playlist.uri, playlistUrl: playlist.url ?? null });
    } catch (err) {
      // The round is still playable track by track; record why there's no playlist.
      this.log(`playlist for round ${roundId} failed: ${String(err)}`);
      repo.updateRound(roundId, { error: `Couldn't save a Spotify playlist: ${friendlyError(err)}` });
    }
  }

  /**
   * Creates threads for branch ideas that are backed by liked tracks.
   * From a seed ("grow"), ideas with 2+ supporting likes start right away and
   * ideas with 1 are proposed. Elsewhere ("deeper") ideas need 2+ likes and are
   * proposed, at most 2 per round.
   */
  private addBranches(parent: Thread, ideas: BranchIdea[], origin: 'grow' | 'deeper'): number {
    const { repo } = this.deps;
    const likedLabels = new Set<string>();
    for (const round of repo.listRounds(parent.id)) {
      for (const row of repo.roundTracks(round.id, parent.userId)) {
        if (row.rating === 'up' || (row.inLibrary && !row.rating)) likedLabels.add(normalizeLabel(label(row)));
      }
    }
    for (const k of repo.knownLikes([parent.id])) likedLabels.add(normalizeLabel(`${k.artists[0] ?? ''} — ${k.name}`));
    const existingNames = new Set(repo.children(parent.id).map((c) => normalize(c.name)));
    let created = 0;
    const limit = origin === 'grow' ? 5 : 2;

    for (const idea of ideas) {
      if (created >= limit) break;
      const nameKey = normalize(idea.name);
      if (!nameKey || existingNames.has(nameKey)) continue;
      const support = new Set(idea.basedOn.map(normalizeLabel).filter((l) => likedLabels.has(l))).size;

      let status: 'active' | 'proposed' | undefined;
      if (origin === 'grow') status = support >= 2 ? 'active' : support === 1 ? 'proposed' : undefined;
      else status = support >= 2 ? 'proposed' : undefined;
      if (!status) continue;

      const child = repo.createThread({
        userId: parent.userId,
        parentId: parent.id,
        name: idea.name,
        kind: idea.kind,
        status,
        description: idea.description,
        rationale: idea.why,
        variant: this.deps.experimentMode ? assignVariant(repo, parent.userId, this.deps.experimentMode) : null,
      });
      existingNames.add(nameKey);
      created++;
      if (status === 'active') {
        const round = repo.createRound(child.id, 'first');
        repo.enqueueJob(parent.userId, 'build_round', { roundId: round.id }, child.id);
      }
    }
    return created;
  }
}

/** Compares "Artist — Title" strings loosely (dash style, accents, case). */
function normalizeLabel(text: string): string {
  const [artist, ...rest] = text.split(/\s+[—–-]\s+/);
  return rest.length ? trackKey(artist ?? '', rest.join(' ')) : normalize(text);
}
