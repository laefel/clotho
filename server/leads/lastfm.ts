import type { Repo } from '../db/repo.js';

const DAY = 86_400_000;

/** Last.fm artist.getSimilar (https://www.last.fm/api/show/artist.getSimilar), cached. */
export class LastFm {
  constructor(
    private readonly repo: Repo,
    private readonly options: { apiKey: string; fetch?: typeof fetch; cacheDays?: number },
  ) {}

  async similarArtists(artist: string, limit = 8): Promise<string[]> {
    const key = `lfm:similar:${artist.toLowerCase()}`;
    const cached = this.repo.cacheGet(key, (this.options.cacheDays ?? 30) * DAY);
    let names: string[] | null;
    if (cached.hit) {
      names = cached.value as string[] | null;
    } else {
      const url = new URL('https://ws.audioscrobbler.com/2.0/');
      url.search = new URLSearchParams({
        method: 'artist.getsimilar',
        artist,
        api_key: this.options.apiKey,
        format: 'json',
        autocorrect: '1',
        limit: '20',
      }).toString();
      const res = await (this.options.fetch ?? fetch)(url.toString(), { signal: AbortSignal.timeout(10_000) });
      const data = (await res.json().catch(() => ({}))) as {
        error?: number;
        similarartists?: { artist?: Array<{ name: string; match?: string }> };
      };
      if (data.error === 6) names = null; // artist not found
      else if (!res.ok || data.error) throw new Error(`Last.fm error ${data.error ?? res.status}`);
      else names = (data.similarartists?.artist ?? []).filter((a) => Number(a.match ?? 1) >= 0.05).map((a) => a.name);
      this.repo.cacheSet(key, names);
    }
    return (names ?? []).slice(0, limit);
  }
}
