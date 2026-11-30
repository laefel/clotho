import type { Repo } from '../db/repo.js';

const ROOT = 'https://musicbrainz.org/ws/2';
const DAY = 86_400_000;

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface MbArtistCredit {
  name: string;
  artist: { id: string; name: string };
}

export interface MbRecording {
  id: string;
  title: string;
  'artist-credit'?: MbArtistCredit[];
  releases?: Array<{ id: string; title: string; date?: string; status?: string }>;
  score?: number;
}

export interface MbRelation {
  type: string;
  direction?: 'forward' | 'backward';
  artist?: { id: string; name: string };
}

/**
 * MusicBrainz (https://musicbrainz.org/doc/MusicBrainz_API). Requests are
 * serialised at one per second, as MusicBrainz asks, and every answer
 * (including "not found") is cached in SQLite for weeks.
 */
export class MusicBrainz {
  private chain: Promise<unknown> = Promise.resolve();
  private last = 0;

  constructor(
    private readonly repo: Repo,
    private readonly options: { userAgent: string; fetch?: typeof fetch; minIntervalMs?: number; cacheDays?: number },
  ) {}

  private async get(path: string, params: Record<string, string>): Promise<any | null> {
    const url = new URL(`${ROOT}${path}`);
    for (const [k, v] of Object.entries({ ...params, fmt: 'json' })) url.searchParams.set(k, v);
    const key = `mb:${url.pathname}${url.search}`;
    const cached = this.repo.cacheGet(key, (this.options.cacheDays ?? 30) * DAY);
    if (cached.hit) return cached.value;

    const run = async () => {
      const wait = this.last + (this.options.minIntervalMs ?? 1100) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      for (let attempt = 0; attempt < 2; attempt++) {
        this.last = Date.now();
        const res = await (this.options.fetch ?? fetch)(url.toString(), {
          headers: { 'user-agent': this.options.userAgent, accept: 'application/json' },
          signal: AbortSignal.timeout(15_000),
        });
        if (res.status === 503 && attempt === 0) {
          await new Promise((r) => setTimeout(r, this.options.minIntervalMs ?? 1500));
          continue;
        }
        if (res.status === 404 || res.status === 400) {
          this.repo.cacheSet(key, null);
          return null;
        }
        if (!res.ok) throw new Error(`MusicBrainz ${res.status} for ${url.pathname}`);
        const data = await res.json();
        this.repo.cacheSet(key, data);
        return data;
      }
      throw new Error('MusicBrainz is rate limiting');
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }

  async recordingsByIsrc(isrc: string): Promise<MbRecording[]> {
    const data = await this.get(`/isrc/${encodeURIComponent(isrc)}`, { inc: 'artists+releases' });
    return data?.recordings ?? [];
  }

  async searchRecording(artist: string, title: string): Promise<MbRecording[]> {
    const q = `recording:"${title.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
    const data = await this.get('/recording', { query: q, limit: '5' });
    return ((data?.recordings ?? []) as MbRecording[]).filter((r) => (r.score ?? 0) >= 85);
  }

  async releaseLabels(releaseId: string): Promise<Array<{ id: string; name: string }>> {
    const data = await this.get(`/release/${releaseId}`, { inc: 'labels' });
    return ((data?.['label-info'] ?? []) as Array<{ label?: { id: string; name: string } }>)
      .map((li) => li.label)
      .filter((l): l is { id: string; name: string } => !!l && !l.name.startsWith('['));
  }

  /** Artists credited on releases from this label (most common first). */
  async labelArtists(labelId: string): Promise<string[]> {
    const data = await this.get('/release', { label: labelId, inc: 'artist-credits', limit: '100' });
    const counts = new Map<string, number>();
    for (const release of (data?.releases ?? []) as Array<{ 'artist-credit'?: MbArtistCredit[] }>) {
      for (const credit of release['artist-credit'] ?? []) {
        const name = credit.artist?.name ?? credit.name;
        if (name && !/various artists/i.test(name)) counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }

  async artistRelations(artistId: string): Promise<MbRelation[]> {
    const data = await this.get(`/artist/${artistId}`, { inc: 'artist-rels' });
    return ((data?.relations ?? []) as MbRelation[]).filter((r) => r.artist?.name);
  }
}
