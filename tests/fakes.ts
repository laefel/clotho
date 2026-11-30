import { normalize } from '../server/spotify/match.js';
import type { CreatedPlaylist, PlaybackState, PlayOptions, SpotifyApi, SpotifyDevice, SpotifyTrack } from '../server/spotify/types.js';
import type { CompletionRequest, CompletionResult, LLMProvider } from '../server/llm/types.js';

let counter = 0;

export function catalogTrack(artist: string, name: string, extra: Partial<SpotifyTrack> = {}): SpotifyTrack {
  const id = `t${++counter}`;
  return {
    id,
    uri: `spotify:track:${id}`,
    name,
    artists: [artist],
    album: `${name} (album)`,
    albumType: 'album',
    releaseDate: '1975-01-01',
    durationMs: 180_000,
    ...extra,
  };
}

/** In-memory stand-in for the Spotify Web API. */
export class FakeSpotify implements SpotifyApi {
  playlists: Array<{ id: string; uri: string; name: string; uris: string[] }> = [];
  plays: PlayOptions[] = [];
  playback: PlaybackState | null = null;
  devices: SpotifyDevice[] = [];
  noActiveDevice = false;
  searches: string[] = [];

  constructor(public catalog: SpotifyTrack[]) {}

  async searchTracks(query: string): Promise<SpotifyTrack[]> {
    this.searches.push(query);
    const field = query.match(/track:"([^"]*)" artist:"([^"]*)"/);
    if (field) {
      const [, title, artist] = field;
      return this.catalog.filter(
        (t) => normalize(t.name).includes(normalize(title!)) && t.artists.some((a) => normalize(a).includes(normalize(artist!))),
      );
    }
    const artistOnly = query.match(/^artist:"([^"]*)"$/);
    if (artistOnly) return this.catalog.filter((t) => t.artists.some((a) => normalize(a).includes(normalize(artistOnly[1]!)))).slice(0, 10);
    const words = normalize(query).split(' ');
    return this.catalog.filter((t) => words.every((w) => normalize(`${t.name} ${t.artists.join(' ')}`).includes(w))).slice(0, 10);
  }

  async createPlaylist(name: string): Promise<CreatedPlaylist> {
    const id = `pl${this.playlists.length + 1}`;
    this.playlists.push({ id, uri: `spotify:playlist:${id}`, name, uris: [] });
    return { id, uri: `spotify:playlist:${id}`, url: `https://open.spotify.com/playlist/${id}` };
  }

  async addTracks(playlistId: string, uris: string[]): Promise<void> {
    this.playlists.find((p) => p.id === playlistId)!.uris.push(...uris);
  }

  async getPlayback() {
    return this.playback;
  }

  async getDevices() {
    return this.devices;
  }

  async play(options: PlayOptions) {
    if (this.noActiveDevice && !options.deviceId) {
      const { SpotifyError } = await import('../server/spotify/types.js');
      throw new SpotifyError('No active device', 404, 'NO_ACTIVE_DEVICE');
    }
    this.plays.push(options);
  }

  async pause() {}
  async next() {}
  async previous() {}

  library = new Set<string>();
  libraryCalls: string[] = [];
  containsFails = false;

  async saveToLibrary(uris: string[]) {
    this.libraryCalls.push(`save ${uris.join(',')}`);
    for (const u of uris) this.library.add(u);
  }

  async removeFromLibrary(uris: string[]) {
    this.libraryCalls.push(`remove ${uris.join(',')}`);
    for (const u of uris) this.library.delete(u);
  }

  async libraryContains(uris: string[]) {
    if (this.containsFails) {
      const { SpotifyError } = await import('../server/spotify/types.js');
      throw new SpotifyError('Forbidden', 403);
    }
    return uris.map((u) => this.library.has(u));
  }
}

type Script = (request: CompletionRequest, lastUserMessage: string) => unknown;

/** An LLM that answers from a script keyed on what the prompt asks for. */
export class ScriptedLLM implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-1';
  calls: CompletionRequest[] = [];

  constructor(private readonly script: Script) {}

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    this.calls.push(request);
    const last = request.messages.at(-1)?.content ?? '';
    const reply = this.script(request, last);
    return { text: typeof reply === 'string' ? reply : JSON.stringify(reply), model: this.model, stopReason: 'end_turn' };
  }
}

export const pick = (artist: string, title: string, why = 'because', direction?: string) => ({ artist, title, why, direction });
