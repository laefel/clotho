import type { SpotifyApi, SpotifyTrack } from './types.js';

/**
 * Lowercase, strip accents and punctuation, drop "(Remastered 2011)" style
 * suffixes and "feat." credits, so "La Danza de los Mirlos (Cumbia de los
 * Pajaritos)" and "la danza de los mirlos" compare equal.
 */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+-\s+.*(remaster|version|mono|stereo|edit|mix|master).*$/i, '')
    .replace(/[([][^)\]]*[)\]]/g, ' ')
    .replace(/\b(feat|ft|featuring)\b\.?.*$/i, '')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Stable key for de-duplicating the same song across releases. */
export function trackKey(artist: string, title: string): string {
  return `${normalize(primaryArtist(artist))}|${normalize(title)}`;
}

/** First credited artist of strings like "Mulatu Astatke & The Heliocentrics". */
export function primaryArtist(artist: string): string {
  return artist.split(/\s*(?:&|,|;|\s\+\s|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\bx\b)\s*/i)[0]?.trim() || artist;
}

function artistMatches(requested: string, candidates: string[]): boolean {
  const wanted = normalize(primaryArtist(requested));
  const full = normalize(requested);
  if (!wanted) return false;
  return candidates.some((c) => {
    const have = normalize(c);
    if (!have) return false;
    return have === wanted || have === full || have.includes(wanted) || wanted.includes(have);
  });
}

function tokens(s: string): Set<string> {
  return new Set(s.split(' ').filter((t) => t.length > 1));
}

function titleScore(requested: string, candidate: string): number {
  const a = normalize(requested);
  const b = normalize(candidate);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (b.startsWith(a) || a.startsWith(b) || b.includes(a) || a.includes(b)) return 2;
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size) return 0;
  let overlap = 0;
  for (const t of ta) if (tb.has(t)) overlap++;
  return overlap / ta.size >= 0.6 ? 1 : 0;
}

const UNWANTED_VERSION = /\b(live|en vivo|ao vivo|remix|karaoke|cover|instrumental|sped up|slowed|acoustic|re-?recorded|demo|tribute|8 ?bit|lullaby)\b/i;

/**
 * Scores a search result against what the agent asked for. Returns -1 for
 * "not this song". Prefers the original recording over live versions, remixes
 * and karaoke, and the original album over compilations.
 */
export function scoreCandidate(requestedArtist: string, requestedTitle: string, track: SpotifyTrack): number {
  if (!artistMatches(requestedArtist, track.artists)) return -1;
  const ts = titleScore(requestedTitle, track.name);
  if (ts === 0) return -1;
  let score = ts * 10;
  const askedForVersion = UNWANTED_VERSION.test(requestedTitle);
  if (!askedForVersion && (UNWANTED_VERSION.test(track.name) || UNWANTED_VERSION.test(track.album))) score -= 8;
  if (track.albumType === 'compilation') score -= 1;
  if (track.releaseDate) {
    const year = Number.parseInt(track.releaseDate.slice(0, 4), 10);
    // Tiny nudge toward older releases, which are more often the originals.
    if (Number.isFinite(year)) score -= Math.max(0, year - 1950) / 200;
  }
  return score;
}

export function pickBest(requestedArtist: string, requestedTitle: string, results: SpotifyTrack[]): SpotifyTrack | undefined {
  let best: SpotifyTrack | undefined;
  let bestScore = -Infinity;
  for (const t of results) {
    const s = scoreCandidate(requestedArtist, requestedTitle, t);
    if (s >= 0 && s > bestScore) {
      best = t;
      bestScore = s;
    }
  }
  return best;
}

function quoteField(value: string): string {
  return value.replace(/"/g, '').trim();
}

/**
 * Finds the Spotify recording for an artist/title pair. When there's no match,
 * also returns that artist's closest titles Spotify did find, so the model can
 * correct a slightly wrong title instead of guessing again.
 */
export async function searchTrack(
  api: SpotifyApi,
  artist: string,
  title: string,
): Promise<{ match?: SpotifyTrack; alternatives: string[] }> {
  const strict = `track:"${quoteField(title)}" artist:"${quoteField(primaryArtist(artist))}"`;
  const strictResults = await api.searchTracks(strict, 10);
  const first = pickBest(artist, title, strictResults);
  if (first) return { match: first, alternatives: [] };
  const loose = `${quoteField(title)} ${quoteField(primaryArtist(artist))}`;
  const looseResults = await api.searchTracks(loose, 10);
  const second = pickBest(artist, title, looseResults);
  if (second) return { match: second, alternatives: [] };

  let byArtist = [...strictResults, ...looseResults].filter((t) => artistMatches(artist, t.artists));
  if (!byArtist.length) byArtist = (await api.searchTracks(`artist:"${quoteField(primaryArtist(artist))}"`, 10)).filter((t) => artistMatches(artist, t.artists));
  const alternatives = [...new Set(byArtist.map((t) => t.name))].slice(0, 4);
  return { alternatives };
}

/** Finds the Spotify recording for an artist/title pair, or undefined. */
export async function findTrack(api: SpotifyApi, artist: string, title: string): Promise<SpotifyTrack | undefined> {
  return (await searchTrack(api, artist, title)).match;
}
