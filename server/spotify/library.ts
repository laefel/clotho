import type { RatingValue } from '../api-types.js';
import type { Repo } from '../db/repo.js';
import { missingScopes } from './auth.js';
import type { SpotifyApi } from './types.js';

/**
 * Mirrors 👍 into the listener's Spotify Liked Songs.
 *
 * - Liking a song saves it, unless it's already in Liked Songs.
 * - Un-liking removes it only if Clotho was the one that saved it, so songs
 *   liked in Spotify beforehand are never touched.
 * - If Spotify can't say whether a song was already saved, it's saved but not
 *   recorded as Clotho's, so it will never be removed.
 *
 * Updates for one user run in order, so quick like/unlike taps don't race.
 */
export class LibrarySync {
  private readonly chains = new Map<number, Promise<void>>();

  constructor(
    private readonly repo: Repo,
    private readonly spotifyFor: (userId: number) => SpotifyApi,
    private readonly options: { enabled: boolean; log?: (message: string) => void },
  ) {}

  private log(message: string) {
    (this.options.log ?? console.log)(`[library] ${message}`);
  }

  /** Resolves once every queued update has been applied (used by tests and shutdown). */
  async flush(): Promise<void> {
    await Promise.all([...this.chains.values()]);
  }

  /** Whether this user's Spotify grant covers Liked Songs. */
  canSync(userId: number): boolean {
    if (!this.options.enabled) return false;
    const user = this.repo.getUser(userId);
    return !!user && missingScopes(user.tokens.scope).length === 0;
  }

  /** Queues the Liked Songs change for a rating change; resolves when it's applied. */
  onRatingChange(userId: number, trackId: string, previous: RatingValue | null, next: RatingValue | null): Promise<void> {
    if (previous === next || (previous !== 'up' && next !== 'up')) return Promise.resolve();
    if (!this.canSync(userId)) return Promise.resolve();
    const uri = this.repo.getTrackUri(trackId);
    if (!uri) return Promise.resolve();

    const run = async () => {
      const api = this.spotifyFor(userId);
      try {
        if (next === 'up') {
          let alreadySaved: boolean | undefined;
          try {
            alreadySaved = (await api.libraryContains([uri]))[0];
          } catch (err) {
            this.log(`contains check failed for ${trackId}: ${String(err)}`);
          }
          if (alreadySaved) return;
          await api.saveToLibrary([uri]);
          if (alreadySaved === false) this.repo.recordLibrarySave(userId, trackId);
        } else if (this.repo.takeLibrarySave(userId, trackId)) {
          await api.removeFromLibrary([uri]);
        }
      } catch (err) {
        this.log(`sync failed for user ${userId}, track ${trackId}: ${String(err)}`);
      }
    };

    const chain = (this.chains.get(userId) ?? Promise.resolve()).then(run);
    this.chains.set(userId, chain);
    void chain.finally(() => {
      if (this.chains.get(userId) === chain) this.chains.delete(userId);
    });
    return chain;
  }
}
