import type { Repo, Thread } from '../db/repo.js';
import { normalize } from '../spotify/match.js';
import type { LastFm } from './lastfm.js';
import type { MbRecording, MusicBrainz } from './musicbrainz.js';

export interface LeadsResult {
  /** Prompt section, or '' when nothing was found. */
  text: string;
  /** Distinct artists and labels offered as leads. */
  count: number;
}

export interface LeadSources {
  musicbrainz?: MusicBrainz;
  lastfm?: LastFm;
}

const RELATION_LABEL: Record<string, string> = {
  'member of band': 'band member',
  collaboration: 'collaboration',
  'supporting musician': 'played with',
  'vocal supporting musician': 'sang with',
  'instrumental supporting musician': 'played with',
  'is person': 'same person as',
  'subgroup': 'subgroup',
  'tribute': 'tribute',
  'teacher': 'teacher/student',
  'founder': 'founder',
};

/** The recording credited to this artist; never a same-titled song by someone else. */
function pickRecording(recordings: MbRecording[], artist: string): MbRecording | undefined {
  const wanted = normalize(artist);
  return recordings.find((r) =>
    (r['artist-credit'] ?? []).some((c) => {
      const have = normalize(c.artist?.name ?? c.name);
      return !!have && (have.includes(wanted) || wanted.includes(have));
    }),
  );
}

function earliestRelease(rec: MbRecording) {
  return [...(rec.releases ?? [])].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'))[0];
}

/**
 * Real-world connections around the tracks a listener liked in this thread
 * (falling back to liked tracks further up the path): the label a record came
 * out on and its other artists, band members and collaborators, and artists
 * that Last.fm listeners also play. Best-effort: lookups that fail or run past
 * the deadline are skipped.
 */
export async function gatherLeads(
  repo: Repo,
  thread: Thread,
  sources: LeadSources,
  options: { maxTracks?: number; timeoutMs?: number; log?: (m: string) => void } = {},
): Promise<LeadsResult> {
  if (!sources.musicbrainz && !sources.lastfm) return { text: '', count: 0 };
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  const chain = [thread.id, ...repo.ancestors(thread).reverse().map((a) => a.id)];
  const liked = repo.likedTracks(chain, thread.userId, options.maxTracks ?? 6);
  if (!liked.length) return { text: '', count: 0 };

  const seenArtists = new Map<string, string[]>(); // artist -> lines already produced
  const offered = new Set<string>();
  const blocks: string[] = [];
  const likedArtists = new Set(liked.map((l) => normalize(l.artist)));
  const fresh = (names: string[]) => names.filter((n) => !likedArtists.has(normalize(n)));

  for (const track of liked) {
    if (Date.now() > deadline) break;
    const lines: string[] = [];
    try {
      const mb = sources.musicbrainz;
      if (mb) {
        const recs = track.isrc ? await mb.recordingsByIsrc(track.isrc) : [];
        const rec = pickRecording(recs.length ? recs : await mb.searchRecording(track.artist, track.name), track.artist);
        const release = rec ? earliestRelease(rec) : undefined;
        if (release && Date.now() < deadline) {
          for (const label of (await mb.releaseLabels(release.id)).slice(0, 1)) {
            const mates = Date.now() < deadline ? fresh(await mb.labelArtists(label.id)).slice(0, 8) : [];
            lines.push(`label: ${label.name}${mates.length ? `; other artists on it: ${mates.join(', ')}` : ''}`);
            offered.add(`label:${label.name}`);
            mates.forEach((m) => offered.add(m));
          }
        }
        const artistId = rec?.['artist-credit']?.[0]?.artist?.id;
        if (artistId && !seenArtists.has(track.artist) && Date.now() < deadline) {
          const rels = (await mb.artistRelations(artistId))
            .map((r) => `${RELATION_LABEL[r.type] ?? r.type}: ${r.artist!.name}`)
            .filter((line, i, all) => all.indexOf(line) === i)
            .slice(0, 8);
          if (rels.length) lines.push(`connected artists: ${rels.join('; ')}`);
          rels.forEach((r) => offered.add(r.split(': ')[1]!));
        }
      }
      if (sources.lastfm && !seenArtists.has(track.artist) && Date.now() < deadline) {
        const similar = fresh(await sources.lastfm.similarArtists(track.artist));
        if (similar.length) lines.push(`listeners also play: ${similar.join(', ')}`);
        similar.forEach((s) => offered.add(s));
      }
    } catch (err) {
      options.log?.(`leads for ${track.artist} — ${track.name} failed: ${String(err)}`);
    }
    seenArtists.set(track.artist, lines);
    if (lines.length) blocks.push(`- ${track.artist} — ${track.name}\n${lines.map((l) => `    ${l}`).join('\n')}`);
  }

  if (!blocks.length) return { text: '', count: 0 };
  const text = `Leads from music databases (real connections around tracks the listener liked; strong starting points, but you're not limited to them):\n${blocks.join('\n')}`;
  return { text, count: offered.size };
}
