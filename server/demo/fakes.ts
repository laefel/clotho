import type { CompletionRequest, CompletionResult, LLMProvider } from '../llm/types.js';
import { normalize, trackKey } from '../spotify/match.js';
import type { CreatedPlaylist, PlaybackState, PlayOptions, SpotifyApi, SpotifyDevice, SpotifyTrack } from '../spotify/types.js';
import { DEMO_CATALOG } from './catalog.js';

/**
 * Simulated Spotify for the demo: search runs over the demo catalog and a
 * pretend phone "plays" whatever you start, advancing in real time.
 */
export class DemoSpotify implements SpotifyApi {
  private playlists = new Map<string, string[]>();
  private queue: string[] = [];
  private contextUri: string | undefined;
  private index = 0;
  private startedAt = 0;
  private pausedAt: number | null = null;
  private readonly device: SpotifyDevice = { id: 'demo-phone', name: 'Demo phone', type: 'Smartphone', isActive: true, isRestricted: false };

  async searchTracks(query: string): Promise<SpotifyTrack[]> {
    const field = query.match(/track:"([^"]*)" artist:"([^"]*)"/);
    const words = normalize(field ? `${field[1]} ${field[2]}` : query).split(' ');
    return DEMO_CATALOG.filter((t) => words.every((w) => normalize(`${t.name} ${t.artists.join(' ')}`).includes(w))).slice(0, 10);
  }

  async createPlaylist(): Promise<CreatedPlaylist> {
    const id = `demo-pl-${this.playlists.size + 1}`;
    this.playlists.set(id, []);
    return { id, uri: `spotify:playlist:${id}`, url: undefined };
  }

  async addTracks(playlistId: string, uris: string[]): Promise<void> {
    this.playlists.set(playlistId, [...(this.playlists.get(playlistId) ?? []), ...uris]);
  }

  registerPlaylist(uri: string, trackUris: string[]) {
    this.playlists.set(uri.replace('spotify:playlist:', ''), trackUris);
  }

  private current(): { track?: SpotifyTrack; progressMs: number } {
    if (!this.queue.length) return { progressMs: 0 };
    const now = this.pausedAt ?? Date.now();
    let elapsed = now - this.startedAt;
    // Advance through the queue as songs "finish".
    while (this.index < this.queue.length) {
      const t = DEMO_CATALOG.find((c) => c.uri === this.queue[this.index]);
      if (!t) break;
      if (elapsed < t.durationMs) return { track: t, progressMs: elapsed };
      elapsed -= t.durationMs;
      this.index++;
      this.startedAt += t.durationMs;
    }
    this.queue = [];
    return { progressMs: 0 };
  }

  async getPlayback(): Promise<PlaybackState | null> {
    const { track, progressMs } = this.current();
    if (!track) return null;
    return { isPlaying: this.pausedAt === null, progressMs, device: this.device, track, contextUri: this.contextUri };
  }

  async getDevices() {
    return [this.device];
  }

  async play(options: PlayOptions): Promise<void> {
    if (options.contextUri) {
      this.queue = this.playlists.get(options.contextUri.replace('spotify:playlist:', '')) ?? [];
      this.contextUri = options.contextUri;
      this.index = options.offsetPosition ?? 0;
      this.startedAt = Date.now();
      this.pausedAt = null;
    } else if (options.uris?.length) {
      this.queue = options.uris;
      this.contextUri = undefined;
      this.index = 0;
      this.startedAt = Date.now();
      this.pausedAt = null;
    } else if (this.pausedAt !== null) {
      this.startedAt += Date.now() - this.pausedAt;
      this.pausedAt = null;
    }
  }

  async pause() {
    if (this.pausedAt === null) this.pausedAt = Date.now();
  }

  async next() {
    this.current();
    if (this.index < this.queue.length - 1) {
      this.index++;
      this.startedAt = this.pausedAt ?? Date.now();
    }
  }

  async previous() {
    this.current();
    this.index = Math.max(0, this.index - 1);
    this.startedAt = this.pausedAt ?? Date.now();
  }

  /** The demo's pretend Liked Songs. */
  readonly library = new Set<string>();

  async saveToLibrary(uris: string[]) {
    for (const u of uris) this.library.add(u);
  }

  async removeFromLibrary(uris: string[]) {
    for (const u of uris) this.library.delete(u);
  }

  async libraryContains(uris: string[]) {
    return uris.map((u) => this.library.has(u));
  }
}

/**
 * A stand-in model for the demo. It can't think, but it answers each prompt
 * in the right shape using the demo catalog, so every button works offline.
 */
export class DemoLLM implements LLMProvider {
  readonly name = 'demo';
  readonly model = 'demo-catalog';

  /** `usedKeys` returns song keys already suggested, so picks stay fresh. */
  constructor(private readonly usedKeys: () => Set<string> = () => new Set()) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const last = req.messages.at(-1)?.content ?? '';
    const first = req.messages[0]?.content ?? '';
    const used = new Set(
      [...first.matchAll(/^\s*[+\-~·] (.+)$/gm), ...(first.match(/never repeat\):\n(.*)/)?.[1]?.split('; ').map((x) => [x, x]) ?? [])].map((m) =>
        normalize(m[1] ?? ''),
      ),
    );
    const taken = this.usedKeys();
    const fresh = DEMO_CATALOG.filter((t) => !used.has(normalize(`${t.artists[0]} — ${t.name}`)) && !taken.has(trackKey(t.artists[0] ?? '', t.name)));
    const shuffle = <T>(xs: T[]) => [...xs].sort(() => Math.random() - 0.5);
    const asPick = (t: (typeof DEMO_CATALOG)[number]) => ({ artist: t.artists[0], title: t.name, why: `From the demo catalog (${t.group})`, direction: t.group });

    let reply: unknown;
    if (last.includes('started a new exploration')) {
      const request = last.match(/request:\n"([^"]*)"/)?.[1] ?? 'Demo';
      reply = {
        name: request.split(' ').slice(-2).join(' ').replace(/^\w/, (c) => c.toUpperCase()).slice(0, 30),
        description: 'A demo seed drawn from the built-in catalog.',
        tracks: shuffle(fresh).slice(0, 14).map(asPick),
      };
    } else if (last.includes('Propose threads to follow next')) {
      const branches: unknown[] = [];
      for (const block of last.split(/\nDirection "/).slice(1)) {
        const name = block.slice(0, block.indexOf('"'));
        const liked = [...block.matchAll(/^\s*\+ (.+)$/gm)].map((m) => m[1]);
        if (liked.length) branches.push({ name, kind: 'Sub-genre', description: `More ${name}.`, why: `You liked ${liked.length} ${name} track(s).`, basedOn: liked });
      }
      reply = { branches };
    } else if (last.includes("couldn't be used")) {
      reply = { tracks: shuffle(fresh).slice(0, 6).map(asPick) };
    } else {
      const liked = [...last.matchAll(/^\s*\+ ([^(\n]+?)(?: \(in .*\))?$/gm)].map((m) => m[1]!.trim());
      const byArtist = new Map<string, string[]>();
      for (const l of liked) {
        const artist = l.split(' — ')[0]!;
        byArtist.set(artist, [...(byArtist.get(artist) ?? []), l]);
      }
      const orbit = [...byArtist.entries()].find(([, ls]) => ls.length >= 2);
      reply = {
        summary: 'A demo round from the built-in catalog.',
        tracks: shuffle(fresh).slice(0, 12).map(asPick),
        branches: orbit ? [{ name: `${orbit[0]}'s orbit`, kind: 'Artist orbit', description: `Around ${orbit[0]}.`, why: `You liked ${orbit[1].length} of their tracks.`, basedOn: orbit[1] }] : [],
      };
    }
    await new Promise((r) => setTimeout(r, 1500)); // feel like a model
    return { text: JSON.stringify(reply), model: this.model, stopReason: 'end_turn' };
  }
}
