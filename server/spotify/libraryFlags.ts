import type { Repo } from '../db/repo.js';
import { missingScopes } from './auth.js';
import type { SpotifyApi } from './types.js';

/** Whether this user's Spotify grant lets Clotho read their Liked Songs. */
export function canReadLibrary(repo: Repo, userId: number): boolean {
  const user = repo.getUser(userId);
  return !!user && !missingScopes(user.tokens.scope).includes('user-library-read');
}

const inFlight = new Set<string>();

/**
 * Marks tracks in these threads' rounds that were already in the listener's
 * Liked Songs before Clotho suggested them. Songs Clotho itself saved there
 * (after a 👍) don't count. Runs once per track; safe to call repeatedly.
 */
export async function flagLibraryTracks(repo: Repo, api: SpotifyApi, userId: number, threadIds: number[]): Promise<number> {
  if (!canReadLibrary(repo, userId)) return 0;
  const key = `${userId}:${threadIds.join(',')}`;
  if (inFlight.has(key)) return 0;
  inFlight.add(key);
  try {
    const rows = repo.uncheckedRoundTracks(threadIds);
    let flagged = 0;
    for (let i = 0; i < rows.length; i += 40) {
      const chunk = rows.slice(i, i + 40);
      const found = await api.libraryContains(chunk.map((r) => r.uri));
      chunk.forEach((r, j) => {
        const inLibrary = !!found[j] && !repo.isLibrarySave(userId, r.trackId);
        repo.setInLibrary(r.roundId, r.trackId, inLibrary);
        if (inLibrary) flagged++;
      });
    }
    return flagged;
  } finally {
    inFlight.delete(key);
  }
}
