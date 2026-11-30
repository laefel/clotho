import type {
  KnownLikeDTO,
  NoteDTO,
  RatingValue,
  RoundBrief,
  RoundDetail,
  RoundMode,
  RoundStatus,
  ThreadStatus,
  ThreadSummary,
  TrackRow,
} from '../api-types.js';
import type { TokenSet } from '../spotify/auth.js';
import { trackKey } from '../spotify/match.js';
import type { SpotifyTrack } from '../spotify/types.js';
import type { DB } from './index.js';

export interface User {
  id: number;
  spotifyId: string;
  displayName: string;
  tokens: TokenSet;
}

export interface Thread {
  id: number;
  userId: number;
  parentId: number | null;
  rootId: number;
  name: string;
  kind: string;
  status: ThreadStatus;
  description: string;
  rationale: string;
  prompt: string | null;
  color: string;
  /** Leads A/B group; null for seeds and threads from before the test. */
  variant: Variant | null;
  createdAt: number;
  updatedAt: number;
}

export type Variant = 'control' | 'leads';

export interface RoundStats {
  leadsCount: number | null;
  candidates: number;
  notFound: number;
  duplicates: number;
  alreadyLiked: number;
  buildMs: number;
}

export interface Round {
  id: number;
  threadId: number;
  number: number;
  mode: RoundMode;
  status: RoundStatus;
  playlistId: string | null;
  playlistUri: string | null;
  playlistUrl: string | null;
  summary: string;
  error: string | null;
  createdAt: number;
}

export interface Job {
  id: number;
  userId: number;
  threadId: number | null;
  type: string;
  payload: Record<string, unknown>;
  status: 'queued' | 'running' | 'done' | 'failed';
  attempts: number;
  error: string | null;
}

export interface RoundTrackInput {
  track: SpotifyTrack;
  why: string;
  direction?: string | null;
  /** false when checked against Liked Songs and not there; omit when unknown. */
  inLibrary?: boolean;
}

/** Colours for top-level branches; descendants inherit their branch's colour. */
export const BRANCH_PALETTE = ['#E4007C', '#2747FF', '#C94F00', '#00777A', '#B3261E', '#6A2BD9', '#0F6E3A', '#9A3412'];
export const SEED_COLOR = '#111111';

const now = () => Date.now();

/* eslint-disable @typescript-eslint/no-explicit-any */
function toThread(r: any): Thread {
  return {
    id: r.id,
    userId: r.user_id,
    parentId: r.parent_id,
    rootId: r.root_id ?? r.id,
    name: r.name,
    kind: r.kind,
    status: r.status,
    description: r.description,
    rationale: r.rationale,
    prompt: r.prompt,
    color: r.color,
    variant: r.variant ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toRound(r: any): Round {
  return {
    id: r.id,
    threadId: r.thread_id,
    number: r.number,
    mode: r.mode,
    status: r.status,
    playlistId: r.playlist_id,
    playlistUri: r.playlist_uri,
    playlistUrl: r.playlist_url,
    summary: r.summary,
    error: r.error,
    createdAt: r.created_at,
  };
}

function toJob(r: any): Job {
  return {
    id: r.id,
    userId: r.user_id,
    threadId: r.thread_id,
    type: r.type,
    payload: JSON.parse(r.payload),
    status: r.status,
    attempts: r.attempts,
    error: r.error,
  };
}

/** All data access lives here so the rest of the app never writes SQL. */
export class Repo {
  constructor(readonly db: DB) {}

  // Users ------------------------------------------------------------------

  upsertUser(spotifyId: string, displayName: string, tokens: TokenSet): User {
    this.db
      .prepare(
        `INSERT INTO users (spotify_id, display_name, access_token, refresh_token, token_expires_at, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (spotify_id) DO UPDATE SET
           display_name = excluded.display_name,
           access_token = excluded.access_token,
           refresh_token = excluded.refresh_token,
           token_expires_at = excluded.token_expires_at,
           scopes = excluded.scopes`,
      )
      .run(spotifyId, displayName, tokens.accessToken, tokens.refreshToken, tokens.expiresAt, tokens.scope ?? null, now());
    return this.getUserBySpotifyId(spotifyId)!;
  }

  private mapUser(r: any): User {
    return {
      id: r.id,
      spotifyId: r.spotify_id,
      displayName: r.display_name,
      tokens: { accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: r.token_expires_at, scope: r.scopes ?? undefined },
    };
  }

  getUser(id: number): User | undefined {
    const r = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return r ? this.mapUser(r) : undefined;
  }

  getUserBySpotifyId(spotifyId: string): User | undefined {
    const r = this.db.prepare('SELECT * FROM users WHERE spotify_id = ?').get(spotifyId);
    return r ? this.mapUser(r) : undefined;
  }

  saveTokens(userId: number, tokens: TokenSet): void {
    this.db
      .prepare('UPDATE users SET access_token = ?, refresh_token = ?, token_expires_at = ?, scopes = COALESCE(?, scopes) WHERE id = ?')
      .run(tokens.accessToken, tokens.refreshToken, tokens.expiresAt, tokens.scope ?? null, userId);
  }

  // Threads ------------------------------------------------------------------

  createThread(input: {
    userId: number;
    parentId: number | null;
    name: string;
    kind: string;
    status: ThreadStatus;
    description?: string;
    rationale?: string;
    prompt?: string | null;
    variant?: Variant | null;
  }): Thread {
    const parent = input.parentId ? this.getThread(input.parentId) : undefined;
    let color = SEED_COLOR;
    if (parent) {
      if (parent.parentId === null) {
        const used = this.children(parent.id).map((c) => c.color);
        color = BRANCH_PALETTE.find((c) => !used.includes(c)) ?? BRANCH_PALETTE[used.length % BRANCH_PALETTE.length]!;
      } else {
        color = parent.color;
      }
    }
    const t = now();
    const info = this.db
      .prepare(
        `INSERT INTO threads (user_id, parent_id, root_id, name, kind, status, description, rationale, prompt, color, variant, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.userId,
        input.parentId,
        parent ? parent.rootId : null,
        input.name,
        input.kind,
        input.status,
        input.description ?? '',
        input.rationale ?? '',
        input.prompt ?? null,
        color,
        input.variant ?? null,
        t,
        t,
      );
    const id = Number(info.lastInsertRowid);
    if (!parent) this.db.prepare('UPDATE threads SET root_id = ? WHERE id = ?').run(id, id);
    return this.getThread(id)!;
  }

  getThread(id: number): Thread | undefined {
    const r = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(id);
    return r ? toThread(r) : undefined;
  }

  /** Returns the thread only if it belongs to the user. */
  getUserThread(userId: number, id: number): Thread | undefined {
    const t = this.getThread(id);
    return t && t.userId === userId ? t : undefined;
  }

  updateThread(id: number, fields: Partial<Pick<Thread, 'name' | 'kind' | 'status' | 'description' | 'rationale'>>): void {
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      sets.push(`${k} = ?`);
      values.push(v);
    }
    if (!sets.length) return;
    sets.push('updated_at = ?');
    values.push(now(), id);
    this.db.prepare(`UPDATE threads SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }

  children(id: number): Thread[] {
    return this.db.prepare('SELECT * FROM threads WHERE parent_id = ? ORDER BY id').all(id).map(toThread);
  }

  /** Ancestors from the seed down to the direct parent. */
  ancestors(thread: Thread): Thread[] {
    const out: Thread[] = [];
    let parentId = thread.parentId;
    while (parentId !== null) {
      const p = this.getThread(parentId);
      if (!p) break;
      out.unshift(p);
      parentId = p.parentId;
    }
    return out;
  }

  listThreads(userId: number): Thread[] {
    return this.db.prepare('SELECT * FROM threads WHERE user_id = ? ORDER BY id').all(userId).map(toThread);
  }

  /** Thread rows plus rating counts, latest round and in-progress flag, for the whole tree. */
  summarizeThreads(userId: number): ThreadSummary[] {
    const threads = this.listThreads(userId);
    const counts = new Map<number, { total: number; liked: number; passed: number }>();
    const rows = this.db
      .prepare(
        `SELECT r.thread_id AS thread_id,
                COUNT(*) AS total,
                SUM(CASE WHEN ra.value = 'up' THEN 1 ELSE 0 END) AS liked,
                SUM(CASE WHEN ra.value = 'down' THEN 1 ELSE 0 END) AS passed
         FROM round_tracks rt
         JOIN rounds r ON r.id = rt.round_id
         JOIN threads t ON t.id = r.thread_id
         LEFT JOIN ratings ra ON ra.round_id = rt.round_id AND ra.track_id = rt.track_id AND ra.user_id = t.user_id
         WHERE t.user_id = ?
         GROUP BY r.thread_id`,
      )
      .all(userId) as Array<{ thread_id: number; total: number; liked: number; passed: number }>;
    for (const r of rows) counts.set(r.thread_id, { total: r.total, liked: r.liked ?? 0, passed: r.passed ?? 0 });

    const latest = new Map<number, RoundBrief & { count: number }>();
    const roundRows = this.db
      .prepare(
        `SELECT r.*, (SELECT COUNT(*) FROM rounds r2 WHERE r2.thread_id = r.thread_id) AS round_count
         FROM rounds r JOIN threads t ON t.id = r.thread_id
         WHERE t.user_id = ? AND r.number = (SELECT MAX(number) FROM rounds r3 WHERE r3.thread_id = r.thread_id)`,
      )
      .all(userId) as any[];
    for (const r of roundRows) {
      latest.set(r.thread_id, { id: r.id, number: r.number, mode: r.mode, status: r.status, error: r.error, count: r.round_count });
    }

    const pendingJobs = new Set(
      (
        this.db
          .prepare(`SELECT DISTINCT thread_id FROM jobs WHERE user_id = ? AND status IN ('queued', 'running') AND thread_id IS NOT NULL`)
          .all(userId) as Array<{ thread_id: number }>
      ).map((r) => r.thread_id),
    );

    const notices = new Map<number, string>();
    const jobRows = this.db
      .prepare(
        `SELECT j.thread_id, j.status, j.error FROM jobs j
         WHERE j.user_id = ? AND j.thread_id IS NOT NULL
           AND j.id = (SELECT MAX(id) FROM jobs j2 WHERE j2.thread_id = j.thread_id)`,
      )
      .all(userId) as Array<{ thread_id: number; status: string; error: string | null }>;
    for (const j of jobRows) if (j.status === 'failed' && j.error) notices.set(j.thread_id, j.error);

    const byId = new Map(threads.map((t) => [t.id, t]));
    const levelOf = (t: Thread): number => {
      let level = 1;
      let p = t.parentId;
      while (p !== null) {
        level++;
        p = byId.get(p)?.parentId ?? null;
      }
      return level;
    };

    return threads.map((t) => {
      const c = counts.get(t.id) ?? { total: 0, liked: 0, passed: 0 };
      const l = latest.get(t.id);
      return {
        id: t.id,
        parentId: t.parentId,
        rootId: t.rootId,
        name: t.name,
        kind: t.kind,
        status: t.status,
        color: t.color,
        level: levelOf(t),
        description: t.description,
        rationale: t.rationale,
        liked: c.liked,
        passed: c.passed,
        unrated: c.total - c.liked - c.passed,
        total: c.total,
        roundCount: l?.count ?? 0,
        latestRound: l ? { id: l.id, number: l.number, mode: l.mode, status: l.status, error: l.error } : null,
        building: l?.status === 'building' || pendingJobs.has(t.id),
        notice: notices.get(t.id) ?? null,
        createdAt: t.createdAt,
      };
    });
  }

  // Rounds -------------------------------------------------------------------

  createRound(threadId: number, mode: RoundMode): Round {
    const next = (this.db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM rounds WHERE thread_id = ?').get(threadId) as { n: number }).n;
    const info = this.db
      .prepare(`INSERT INTO rounds (thread_id, number, mode, status, created_at) VALUES (?, ?, ?, 'building', ?)`)
      .run(threadId, next, mode, now());
    return this.getRound(Number(info.lastInsertRowid))!;
  }

  getRound(id: number): Round | undefined {
    const r = this.db.prepare('SELECT * FROM rounds WHERE id = ?').get(id);
    return r ? toRound(r) : undefined;
  }

  listRounds(threadId: number): Round[] {
    return this.db.prepare('SELECT * FROM rounds WHERE thread_id = ? ORDER BY number').all(threadId).map(toRound);
  }

  latestRound(threadId: number): Round | undefined {
    const r = this.db.prepare('SELECT * FROM rounds WHERE thread_id = ? ORDER BY number DESC LIMIT 1').get(threadId);
    return r ? toRound(r) : undefined;
  }

  updateRound(
    id: number,
    fields: Partial<Pick<Round, 'status' | 'summary' | 'error' | 'playlistId' | 'playlistUri' | 'playlistUrl'>>,
  ): void {
    const column: Record<string, string> = {
      status: 'status',
      summary: 'summary',
      error: 'error',
      playlistId: 'playlist_id',
      playlistUri: 'playlist_uri',
      playlistUrl: 'playlist_url',
    };
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      sets.push(`${column[k]} = ?`);
      values.push(v);
    }
    if (!sets.length) return;
    values.push(id);
    this.db.prepare(`UPDATE rounds SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  }

  saveRoundStats(id: number, stats: RoundStats): void {
    this.db
      .prepare('UPDATE rounds SET leads_count = ?, candidates = ?, not_found = ?, duplicates = ?, already_liked = ?, build_ms = ? WHERE id = ?')
      .run(stats.leadsCount, stats.candidates, stats.notFound, stats.duplicates, stats.alreadyLiked, stats.buildMs, id);
  }

  /** Liked tracks in these threads' ready rounds, newest first, for lead lookups. */
  likedTracks(threadIds: number[], userId: number, limit: number): Array<{ id: string; name: string; artist: string; isrc: string | null }> {
    if (!threadIds.length) return [];
    const ids = threadIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT tr.id, tr.name, tr.artists, tr.isrc, r.thread_id, ra.created_at AS at FROM ratings ra
           JOIN rounds r ON r.id = ra.round_id
           JOIN tracks tr ON tr.id = ra.track_id
           WHERE ra.user_id = ? AND ra.value = 'up' AND r.thread_id IN (${ids})
           UNION
           SELECT tr.id, tr.name, tr.artists, tr.isrc, k.thread_id, k.created_at AS at FROM known_likes k
           JOIN tracks tr ON tr.id = k.track_id
           WHERE k.user_id = ? AND k.thread_id IN (${ids})
           UNION
           SELECT tr.id, tr.name, tr.artists, tr.isrc, r.thread_id, r.created_at AS at FROM round_tracks rt
           JOIN rounds r ON r.id = rt.round_id
           JOIN tracks tr ON tr.id = rt.track_id
           WHERE rt.in_library = 1 AND r.thread_id IN (${ids})
         ) ORDER BY at DESC`,
      )
      .all(userId, ...threadIds, userId, ...threadIds, ...threadIds) as Array<{ id: string; name: string; artists: string; isrc: string | null; thread_id: number }>;
    // Keep the caller's thread order (own thread first, then nearest ancestors).
    const order = new Map(threadIds.map((id, i) => [id, i]));
    rows.sort((a, b) => order.get(a.thread_id)! - order.get(b.thread_id)!);
    const seen = new Set<string>();
    return rows
      .filter((r) => !seen.has(r.id) && seen.add(r.id))
      .slice(0, limit)
      .map((r) => ({ id: r.id, name: r.name, artist: (JSON.parse(r.artists) as string[])[0] ?? '', isrc: r.isrc }));
  }

  variantCounts(userId: number): Record<Variant, number> {
    const rows = this.db
      .prepare(`SELECT variant, COUNT(*) AS n FROM threads WHERE user_id = ? AND variant IS NOT NULL GROUP BY variant`)
      .all(userId) as Array<{ variant: Variant; n: number }>;
    const out: Record<Variant, number> = { control: 0, leads: 0 };
    for (const r of rows) out[r.variant] = r.n;
    return out;
  }

  cacheGet(key: string, maxAgeMs: number): { hit: boolean; value: unknown } {
    const r = this.db.prepare('SELECT value, fetched_at FROM lead_cache WHERE key = ?').get(key) as
      | { value: string | null; fetched_at: number }
      | undefined;
    if (!r || Date.now() - r.fetched_at > maxAgeMs) return { hit: false, value: undefined };
    return { hit: true, value: r.value === null ? null : JSON.parse(r.value) };
  }

  cacheSet(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO lead_cache (key, value, fetched_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at')
      .run(key, value === null || value === undefined ? null : JSON.stringify(value), Date.now());
  }

  findRoundByPlaylistUri(userId: number, uri: string): Round | undefined {
    const r = this.db
      .prepare(`SELECT r.* FROM rounds r JOIN threads t ON t.id = r.thread_id WHERE t.user_id = ? AND r.playlist_uri = ?`)
      .get(userId, uri);
    return r ? toRound(r) : undefined;
  }

  /** The most recent round of this user's that contains the track. */
  findRoundForTrack(userId: number, trackId: string): Round | undefined {
    const r = this.db
      .prepare(
        `SELECT r.* FROM round_tracks rt
         JOIN rounds r ON r.id = rt.round_id
         JOIN threads t ON t.id = r.thread_id
         WHERE t.user_id = ? AND rt.track_id = ?
         ORDER BY r.id DESC LIMIT 1`,
      )
      .get(userId, trackId);
    return r ? toRound(r) : undefined;
  }

  roundHasTrack(roundId: number, trackId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM round_tracks WHERE round_id = ? AND track_id = ?').get(roundId, trackId);
  }

  // Tracks -------------------------------------------------------------------

  upsertTrack(t: SpotifyTrack): void {
    this.db
      .prepare(
        `INSERT INTO tracks (id, uri, name, artists, album, release_date, duration_ms, image_url, url, norm_key, isrc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET image_url = excluded.image_url, url = excluded.url, isrc = COALESCE(excluded.isrc, tracks.isrc)`,
      )
      .run(
        t.id,
        t.uri,
        t.name,
        JSON.stringify(t.artists),
        t.album,
        t.releaseDate ?? null,
        t.durationMs,
        t.imageUrl ?? null,
        t.url ?? null,
        trackKey(t.artists[0] ?? '', t.name),
        t.isrc ?? null,
      );
  }

  setRoundTracks(roundId: number, items: RoundTrackInput[]): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM round_tracks WHERE round_id = ?').run(roundId);
      const insert = this.db.prepare(
        'INSERT INTO round_tracks (round_id, track_id, position, why, direction, in_library) VALUES (?, ?, ?, ?, ?, ?)',
      );
      items.forEach((item, i) => {
        this.upsertTrack(item.track);
        insert.run(roundId, item.track.id, i, item.why, item.direction ?? null, item.inLibrary === undefined ? null : item.inLibrary ? 1 : 0);
      });
    })();
  }

  roundTracks(roundId: number, userId: number): TrackRow[] {
    const rows = this.db
      .prepare(
        `SELECT rt.position, rt.why, rt.direction, rt.in_library, tr.*, ra.value AS rating, ra.source AS rating_source
         FROM round_tracks rt
         JOIN tracks tr ON tr.id = rt.track_id
         LEFT JOIN ratings ra ON ra.round_id = rt.round_id AND ra.track_id = rt.track_id AND ra.user_id = ?
         WHERE rt.round_id = ?
         ORDER BY rt.position`,
      )
      .all(userId, roundId) as any[];
    return rows.map((r) => ({
      id: r.id,
      uri: r.uri,
      name: r.name,
      artists: JSON.parse(r.artists),
      album: r.album,
      imageUrl: r.image_url,
      url: r.url,
      position: r.position,
      why: r.why,
      direction: r.direction,
      rating: r.rating ?? null,
      ratingSource: r.rating_source ?? null,
      inLibrary: r.in_library === 1,
    }));
  }

  roundDetail(round: Round, userId: number): RoundDetail {
    return {
      id: round.id,
      number: round.number,
      mode: round.mode,
      status: round.status,
      error: round.error,
      summary: round.summary,
      playlistUrl: round.playlistUrl,
      playlistUri: round.playlistUri,
      createdAt: round.createdAt,
      tracks: this.roundTracks(round.id, userId),
    };
  }

  /** Spotify IDs and song keys of everything ever suggested to this user, so nothing repeats. */
  suggestedSet(userId: number): { ids: Set<string>; keys: Set<string> } {
    const rows = this.db
      .prepare(
        `SELECT tr.id, tr.norm_key FROM round_tracks rt
         JOIN tracks tr ON tr.id = rt.track_id
         JOIN rounds r ON r.id = rt.round_id
         JOIN threads t ON t.id = r.thread_id
         WHERE t.user_id = ?
         UNION
         SELECT tr.id, tr.norm_key FROM known_likes k JOIN tracks tr ON tr.id = k.track_id WHERE k.user_id = ?`,
      )
      .all(userId, userId) as Array<{ id: string; norm_key: string }>;
    return { ids: new Set(rows.map((r) => r.id)), keys: new Set(rows.map((r) => r.norm_key)) };
  }

  /** "Artist — Title" for every track suggested under one seed, oldest first. */
  suggestedInTree(rootId: number, limit = 400): string[] {
    const rows = this.db
      .prepare(
        `SELECT tr.name, tr.artists FROM round_tracks rt
         JOIN tracks tr ON tr.id = rt.track_id
         JOIN rounds r ON r.id = rt.round_id
         JOIN threads t ON t.id = r.thread_id
         WHERE t.root_id = ?
         ORDER BY r.id DESC, rt.position
         LIMIT ?`,
      )
      .all(rootId, limit) as Array<{ name: string; artists: string }>;
    return rows.map((r) => `${(JSON.parse(r.artists) as string[])[0] ?? ''} — ${r.name}`);
  }

  // Ratings ------------------------------------------------------------------

  setRating(userId: number, roundId: number, trackId: string, value: RatingValue | null, source: 'tap' | 'skip' = 'tap'): void {
    if (value === null) {
      this.db.prepare('DELETE FROM ratings WHERE user_id = ? AND round_id = ? AND track_id = ?').run(userId, roundId, trackId);
      return;
    }
    if (source === 'skip') {
      // A skip never overrides something the user tapped.
      this.db
        .prepare(`INSERT OR IGNORE INTO ratings (user_id, round_id, track_id, value, source, created_at) VALUES (?, ?, ?, ?, 'skip', ?)`)
        .run(userId, roundId, trackId, value, now());
      return;
    }
    this.db
      .prepare(
        `INSERT INTO ratings (user_id, round_id, track_id, value, source, created_at) VALUES (?, ?, ?, ?, 'tap', ?)
         ON CONFLICT (user_id, round_id, track_id) DO UPDATE SET value = excluded.value, source = 'tap', created_at = excluded.created_at`,
      )
      .run(userId, roundId, trackId, value, now());
  }

  getRating(userId: number, roundId: number, trackId: string): RatingValue | null {
    const r = this.db
      .prepare('SELECT value FROM ratings WHERE user_id = ? AND round_id = ? AND track_id = ?')
      .get(userId, roundId, trackId) as { value: RatingValue } | undefined;
    return r?.value ?? null;
  }

  getTrackUri(trackId: string): string | undefined {
    return (this.db.prepare('SELECT uri FROM tracks WHERE id = ?').get(trackId) as { uri: string } | undefined)?.uri;
  }

  // Liked Songs ----------------------------------------------------------------

  /** A pick that was already in the listener's Liked Songs: left out of the round, kept as a like. */
  addKnownLike(userId: number, threadId: number, roundId: number | null, track: SpotifyTrack, direction?: string | null): void {
    this.upsertTrack(track);
    this.db
      .prepare('INSERT OR IGNORE INTO known_likes (user_id, thread_id, round_id, track_id, direction, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, threadId, roundId, track.id, direction ?? null, now());
  }

  /** Known likes on these threads, with the thread they were found in. */
  knownLikes(threadIds: number[]): Array<{ threadId: number; name: string; artists: string[]; direction: string | null }> {
    if (!threadIds.length) return [];
    const rows = this.db
      .prepare(
        `SELECT k.thread_id, k.direction, tr.name, tr.artists FROM known_likes k JOIN tracks tr ON tr.id = k.track_id
         WHERE k.thread_id IN (${threadIds.map(() => '?').join(',')}) ORDER BY k.created_at`,
      )
      .all(...threadIds) as Array<{ thread_id: number; direction: string | null; name: string; artists: string }>;
    return rows.map((r) => ({ threadId: r.thread_id, name: r.name, artists: JSON.parse(r.artists), direction: r.direction }));
  }

  knownLikesFor(thread: Thread): KnownLikeDTO[] {
    const chain = [...this.ancestors(thread), thread];
    const names = new Map(chain.map((t) => [t.id, t.name]));
    return this.knownLikes(chain.map((t) => t.id)).map((k) => ({
      name: k.name,
      artists: k.artists,
      threadName: names.get(k.threadId) ?? '',
      inherited: k.threadId !== thread.id,
    }));
  }

  /** Round tracks in these threads not yet checked against Liked Songs. */
  uncheckedRoundTracks(threadIds: number[]): Array<{ roundId: number; trackId: string; uri: string }> {
    if (!threadIds.length) return [];
    return (
      this.db
        .prepare(
          `SELECT rt.round_id, rt.track_id, tr.uri FROM round_tracks rt
           JOIN rounds r ON r.id = rt.round_id JOIN tracks tr ON tr.id = rt.track_id
           WHERE rt.in_library IS NULL AND r.thread_id IN (${threadIds.map(() => '?').join(',')})`,
        )
        .all(...threadIds) as Array<{ round_id: number; track_id: string; uri: string }>
    ).map((r) => ({ roundId: r.round_id, trackId: r.track_id, uri: r.uri }));
  }

  setInLibrary(roundId: number, trackId: string, inLibrary: boolean): void {
    this.db.prepare('UPDATE round_tracks SET in_library = ? WHERE round_id = ? AND track_id = ?').run(inLibrary ? 1 : 0, roundId, trackId);
  }

  isLibrarySave(userId: number, trackId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM library_saves WHERE user_id = ? AND track_id = ?').get(userId, trackId);
  }

  recordLibrarySave(userId: number, trackId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO library_saves (user_id, track_id, created_at) VALUES (?, ?, ?)').run(userId, trackId, now());
  }

  /** Forgets a save; returns true if Clotho had saved it. */
  takeLibrarySave(userId: number, trackId: string): boolean {
    return this.db.prepare('DELETE FROM library_saves WHERE user_id = ? AND track_id = ?').run(userId, trackId).changes > 0;
  }

  // Notes --------------------------------------------------------------------

  addNote(userId: number, threadId: number, text: string, trackId?: string | null): number {
    const info = this.db
      .prepare('INSERT INTO notes (user_id, thread_id, track_id, text, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, threadId, trackId ?? null, text, now());
    return Number(info.lastInsertRowid);
  }

  deleteNote(userId: number, noteId: number): boolean {
    return this.db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?').run(noteId, userId).changes > 0;
  }

  /** Notes on the thread itself and on every ancestor (they steer everything below them). */
  notesFor(thread: Thread): NoteDTO[] {
    const chain = [...this.ancestors(thread), thread];
    const names = new Map(chain.map((t) => [t.id, t.name]));
    const ids = chain.map((t) => t.id);
    const rows = this.db
      .prepare(`SELECT * FROM notes WHERE thread_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at`)
      .all(...ids) as any[];
    return rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      threadName: names.get(r.thread_id) ?? '',
      text: r.text,
      inherited: r.thread_id !== thread.id,
      createdAt: r.created_at,
    }));
  }

  // Jobs -------------------------------------------------------------------

  enqueueJob(userId: number, type: string, payload: Record<string, unknown>, threadId: number | null): number {
    const t = now();
    const info = this.db
      .prepare(`INSERT INTO jobs (user_id, thread_id, type, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)`)
      .run(userId, threadId, type, JSON.stringify(payload), t, t);
    return Number(info.lastInsertRowid);
  }

  claimNextJob(): Job | undefined {
    const r = this.db
      .prepare(
        `UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ?
         WHERE id = (SELECT id FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1)
         RETURNING *`,
      )
      .get(now());
    return r ? toJob(r) : undefined;
  }

  finishJob(id: number, error?: string): void {
    this.db
      .prepare('UPDATE jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?')
      .run(error ? 'failed' : 'done', error ?? null, now(), id);
  }

  /** After a restart, put interrupted jobs back in the queue. */
  requeueRunningJobs(): number {
    return this.db.prepare(`UPDATE jobs SET status = 'queued', updated_at = ? WHERE status = 'running'`).run(now()).changes;
  }

  hasPendingJob(threadId: number): boolean {
    return !!this.db.prepare(`SELECT 1 FROM jobs WHERE thread_id = ? AND status IN ('queued', 'running') LIMIT 1`).get(threadId);
  }
}
