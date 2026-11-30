import { refreshTokens, type SpotifyAppCredentials, type TokenSet } from './auth.js';
import {
  SpotifyError,
  type CreatedPlaylist,
  type PlaybackState,
  type PlayOptions,
  type SpotifyApi,
  type SpotifyDevice,
  type SpotifyTrack,
} from './types.js';

const API = 'https://api.spotify.com/v1';

export interface TokenStore {
  get(): TokenSet;
  save(tokens: TokenSet): void;
}

interface RawTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms: number;
  artists?: Array<{ name: string }>;
  album?: {
    name?: string;
    album_type?: string;
    release_date?: string;
    images?: Array<{ url: string; width?: number | null }>;
  };
  external_urls?: { spotify?: string };
  external_ids?: { isrc?: string };
  type?: string;
}

export function mapTrack(raw: RawTrack): SpotifyTrack {
  const images = raw.album?.images ?? [];
  // Prefer a mid-sized cover for the now-playing bar.
  const image = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0)).find((i) => (i.width ?? 0) >= 200) ?? images[0];
  return {
    id: raw.id,
    uri: raw.uri,
    name: raw.name,
    artists: (raw.artists ?? []).map((a) => a.name),
    album: raw.album?.name ?? '',
    albumType: raw.album?.album_type,
    releaseDate: raw.album?.release_date,
    durationMs: raw.duration_ms,
    imageUrl: image?.url,
    url: raw.external_urls?.spotify,
    isrc: raw.external_ids?.isrc?.toUpperCase(),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Spotify Web API client for one user. Refreshes the access token shortly
 * before expiry, and once more on a 401; backs off on 429 using Retry-After.
 */
export class SpotifyClient implements SpotifyApi {
  constructor(
    private readonly creds: SpotifyAppCredentials,
    private readonly tokens: TokenStore,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async accessToken(force = false): Promise<string> {
    const current = this.tokens.get();
    if (!force && current.expiresAt - Date.now() > 60_000) return current.accessToken;
    const next = await refreshTokens(this.creds, current.refreshToken, this.fetchImpl);
    this.tokens.save(next);
    return next.accessToken;
  }

  private async request<T>(method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<T | null> {
    const url = new URL(`${API}${path}`);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);

    let refreshed = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      const token = await this.accessToken();
      const res = await this.fetchImpl(url.toString(), {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.accessToken(true);
        continue;
      }
      if (res.status === 429 || res.status === 502 || res.status === 503) {
        const retryAfter = Number(res.headers.get('retry-after') ?? '1');
        await sleep(Math.min(Number.isFinite(retryAfter) ? retryAfter : 1, 10) * 1000);
        continue;
      }
      const text = await res.text();
      if (!res.ok) {
        let reason: string | undefined;
        let message = text.slice(0, 300);
        try {
          const parsed = JSON.parse(text) as { error?: { message?: string; reason?: string } };
          reason = parsed.error?.reason;
          message = parsed.error?.message ?? message;
        } catch {
          // keep raw text
        }
        throw new SpotifyError(`Spotify ${method} ${path} failed (${res.status}): ${message}`, res.status, reason);
      }
      if (!text) return null;
      try {
        return JSON.parse(text) as T;
      } catch {
        return null; // some player endpoints return non-JSON bodies on success
      }
    }
    throw new SpotifyError(`Spotify ${method} ${path} kept failing; try again shortly`, 503);
  }

  async searchTracks(query: string, limit = 10): Promise<SpotifyTrack[]> {
    // Development Mode apps may request at most 10 results per search.
    const data = await this.request<{ tracks?: { items?: RawTrack[] } }>('GET', '/search', undefined, {
      q: query,
      type: 'track',
      limit: String(Math.min(Math.max(limit, 1), 10)),
    });
    return (data?.tracks?.items ?? []).filter((t) => t && t.id).map(mapTrack);
  }

  async createPlaylist(name: string, description: string): Promise<CreatedPlaylist> {
    const data = await this.request<{ id: string; uri: string; external_urls?: { spotify?: string } }>('POST', '/me/playlists', {
      name: name.slice(0, 100),
      description: description.slice(0, 300),
      public: false,
    });
    if (!data) throw new SpotifyError('Spotify returned no playlist', 500);
    return { id: data.id, uri: data.uri, url: data.external_urls?.spotify };
  }

  async addTracks(playlistId: string, uris: string[]): Promise<void> {
    for (let i = 0; i < uris.length; i += 100) {
      await this.request('POST', `/playlists/${encodeURIComponent(playlistId)}/items`, { uris: uris.slice(i, i + 100) });
    }
  }

  async getPlayback(): Promise<PlaybackState | null> {
    const data = await this.request<{
      is_playing: boolean;
      progress_ms: number | null;
      device?: { id: string | null; name: string; type: string; is_active: boolean; is_restricted: boolean };
      item?: RawTrack | null;
      context?: { uri?: string } | null;
    }>('GET', '/me/player');
    if (!data) return null;
    return {
      isPlaying: data.is_playing,
      progressMs: data.progress_ms ?? 0,
      device: data.device ? mapDevice(data.device) : undefined,
      track: data.item && data.item.type !== 'episode' && data.item.id ? mapTrack(data.item) : undefined,
      contextUri: data.context?.uri ?? undefined,
    };
  }

  async getDevices(): Promise<SpotifyDevice[]> {
    const data = await this.request<{
      devices?: Array<{ id: string | null; name: string; type: string; is_active: boolean; is_restricted: boolean }>;
    }>('GET', '/me/player/devices');
    return (data?.devices ?? []).map(mapDevice);
  }

  async play(options: PlayOptions): Promise<void> {
    const body: Record<string, unknown> = {};
    if (options.contextUri) body.context_uri = options.contextUri;
    if (options.uris) body.uris = options.uris;
    if (options.contextUri && options.offsetPosition !== undefined) body.offset = { position: options.offsetPosition };
    await this.request('PUT', '/me/player/play', body, options.deviceId ? { device_id: options.deviceId } : undefined);
  }

  async pause(): Promise<void> {
    await this.request('PUT', '/me/player/pause');
  }

  async next(): Promise<void> {
    await this.request('POST', '/me/player/next');
  }

  async previous(): Promise<void> {
    await this.request('POST', '/me/player/previous');
  }

  async saveToLibrary(uris: string[]): Promise<void> {
    for (let i = 0; i < uris.length; i += 40) {
      await this.request('PUT', '/me/library', undefined, { uris: uris.slice(i, i + 40).join(',') });
    }
  }

  async removeFromLibrary(uris: string[]): Promise<void> {
    for (let i = 0; i < uris.length; i += 40) {
      await this.request('DELETE', '/me/library', undefined, { uris: uris.slice(i, i + 40).join(',') });
    }
  }

  async libraryContains(uris: string[]): Promise<boolean[]> {
    const out: boolean[] = [];
    for (let i = 0; i < uris.length; i += 40) {
      const chunk = uris.slice(i, i + 40);
      const data = await this.request<boolean[]>('GET', '/me/library/contains', undefined, { uris: chunk.join(',') });
      out.push(...(Array.isArray(data) ? data : chunk.map(() => false)));
    }
    return out;
  }
}

function mapDevice(d: { id: string | null; name: string; type: string; is_active: boolean; is_restricted: boolean }): SpotifyDevice {
  return { id: d.id, name: d.name, type: d.type, isActive: d.is_active, isRestricted: d.is_restricted };
}
