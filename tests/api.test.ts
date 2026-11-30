import { beforeEach, describe, expect, it } from 'vitest';
import type { PlayerDTO, ThreadDetail, TreeResponse } from '../server/api-types.js';
import { loadConfig } from '../server/config.js';
import { Actions } from '../server/curator/actions.js';
import { openDatabase } from '../server/db/index.js';
import { Repo } from '../server/db/repo.js';
import { createApp } from '../server/http/app.js';
import { SkipTracker } from '../server/player/tracker.js';
import { SPOTIFY_SCOPES } from '../server/spotify/auth.js';
import { LibrarySync } from '../server/spotify/library.js';
import { catalogTrack, FakeSpotify } from './fakes.js';

const config = loadConfig({
  SPOTIFY_CLIENT_ID: 'cid',
  SPOTIFY_CLIENT_SECRET: 'secret',
  SESSION_SECRET: 'x'.repeat(40),
  APP_URL: 'https://clotho.test',
  LLM_PROVIDER: 'anthropic',
  ANTHROPIC_API_KEY: 'k',
});

/** Answers Spotify's token and profile endpoints during the OAuth callback. */
const spotifyAccountsFetch = (async (url: string | URL | Request) => {
  const u = String(url);
  if (u.endsWith('/api/token')) {
    return new Response(JSON.stringify({ access_token: 'acc', refresh_token: 'ref', expires_in: 3600, scope: SPOTIFY_SCOPES.join(' ') }));
  }
  if (u.endsWith('/v1/me')) return new Response(JSON.stringify({ id: 'listener', display_name: 'Lis' }));
  return new Response('nope', { status: 404 });
}) as typeof fetch;

function setup() {
  const repo = new Repo(openDatabase(':memory:'));
  const tracks = [catalogTrack('Los Mirlos', 'Sonido Amazonico'), catalogTrack('Ranil', 'Marlenita'), catalogTrack('Ranil', 'Vuelo a Saturno')];
  const spotify = new FakeSpotify(tracks);
  const tracker = new SkipTracker(repo, { enabled: true, thresholdMs: 30_000 });
  const library = new LibrarySync(repo, () => spotify, { enabled: true, log: () => {} });
  const app = createApp({ config, repo, actions: new Actions(repo), spotifyFor: () => spotify, tracker, library, fetchImpl: spotifyAccountsFetch });
  return { repo, spotify, app, tracks, tracker, library };
}

function cookieJar() {
  const jar = new Map<string, string>();
  return {
    store(res: Response) {
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const [name, ...rest] = pair!.split('=');
        jar.set(name!.trim(), rest.join('='));
      }
    },
    header() {
      return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

async function signIn(app: ReturnType<typeof setup>['app']) {
  const jar = cookieJar();
  const login = await app.request('/auth/login');
  expect(login.status).toBe(302);
  const authorize = new URL(login.headers.get('location')!);
  expect(authorize.host).toBe('accounts.spotify.com');
  expect(authorize.searchParams.get('redirect_uri')).toBe('https://clotho.test/auth/callback');
  expect(authorize.searchParams.get('scope')).toContain('user-modify-playback-state');
  jar.store(login);
  const state = authorize.searchParams.get('state')!;
  const cb = await app.request(`/auth/callback?code=abc&state=${state}`, { headers: { cookie: jar.header() } });
  expect(cb.status).toBe(302);
  expect(cb.headers.get('location')).toBe('/');
  jar.store(cb);
  return jar;
}

describe('HTTP API', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
  });

  it('rejects a callback with the wrong state', async () => {
    const res = await env.app.request('/auth/callback?code=abc&state=forged');
    expect(res.headers.get('location')).toBe('/?login_error=state_mismatch');
  });

  it('requires a session, and the custom header on mutations', async () => {
    expect((await env.app.request('/api/tree')).status).toBe(401);
    const jar = await signIn(env.app);
    const tree = await env.app.request('/api/tree', { headers: { cookie: jar.header() } });
    expect(tree.status).toBe(200);
    expect(((await tree.json()) as TreeResponse).user.displayName).toBe('Lis');

    const noHeader = await env.app.request('/api/seeds', {
      method: 'POST',
      headers: { cookie: jar.header(), 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'cumbia' }),
    });
    expect(noHeader.status).toBe(403);
  });

  it('creates a seed, serves thread detail, and records ratings', async () => {
    const { app, repo, tracks } = env;
    const jar = await signIn(app);
    const headers = { cookie: jar.header(), 'content-type': 'application/json', 'x-clotho': '1' };

    const created = await app.request('/api/seeds', { method: 'POST', headers, body: JSON.stringify({ prompt: 'make me a cumbia playlist' }) });
    expect(created.status).toBe(201);
    const { threadId } = (await created.json()) as { threadId: number };

    // Pretend the job finished.
    const round = repo.latestRound(threadId)!;
    repo.setRoundTracks(round.id, tracks.map((t) => ({ track: t, why: 'w', direction: 'Chicha' })));
    repo.updateRound(round.id, { status: 'ready', playlistUri: 'spotify:playlist:p1' });

    const detailRes = await app.request(`/api/threads/${threadId}`, { headers });
    const detail = (await detailRes.json()) as ThreadDetail;
    expect(detail.thread.status).toBe('seed');
    expect(detail.thread.prompt).toBe('make me a cumbia playlist');
    expect(detail.rounds[0]!.tracks).toHaveLength(3);

    const rated = await app.request('/api/ratings', {
      method: 'POST',
      headers,
      body: JSON.stringify({ roundId: round.id, trackId: tracks[0]!.id, value: 'up' }),
    });
    expect(rated.status).toBe(200);
    expect(repo.getRating(1, round.id, tracks[0]!.id)).toBe('up');

    const bad = await app.request('/api/ratings', { method: 'POST', headers, body: JSON.stringify({ roundId: round.id, trackId: 'nope', value: 'up' }) });
    expect(bad.status).toBe(404);

    const busy = await app.request(`/api/threads/${threadId}/widen`, { method: 'POST', headers });
    expect(busy.status).toBe(400); // seeds don't widen

    const note = await app.request(`/api/threads/${threadId}/notes`, { method: 'POST', headers, body: JSON.stringify({ text: 'more organ' }) });
    expect(note.status).toBe(201);
  });

  it('matches what is playing to a round and turns early skips into soft passes', async () => {
    const { app, repo, spotify, tracks } = env;
    const jar = await signIn(app);
    const headers = { cookie: jar.header(), 'x-clotho': '1', 'content-type': 'application/json' };
    const user = repo.getUserBySpotifyId('listener')!;
    const seed = repo.createThread({ userId: user.id, parentId: null, name: 'Cumbia', kind: 'Seed', status: 'seed' });
    const round = repo.createRound(seed.id, 'seed');
    repo.setRoundTracks(round.id, tracks.map((t) => ({ track: t, why: 'w' })));
    repo.updateRound(round.id, { status: 'ready', playlistUri: 'spotify:playlist:p1' });

    spotify.playback = { isPlaying: true, progressMs: 5_000, track: tracks[0], contextUri: 'spotify:playlist:p1' };
    const first = (await (await app.request('/api/player', { headers })).json()) as PlayerDTO;
    expect(first.match).toMatchObject({ roundId: round.id, threadName: 'Cumbia', rating: null });

    // Track changes 5 seconds in: that's a skip.
    spotify.playback = { isPlaying: true, progressMs: 1_000, track: tracks[1], contextUri: 'spotify:playlist:p1' };
    await app.request('/api/player', { headers });
    expect(repo.getRating(user.id, round.id, tracks[0]!.id)).toBe('down');

    // A tapped like is never overwritten by a skip.
    repo.setRating(user.id, round.id, tracks[1]!.id, 'up');
    spotify.playback = { isPlaying: true, progressMs: 1_000, track: tracks[2], contextUri: 'spotify:playlist:p1' };
    await app.request('/api/player', { headers });
    expect(repo.getRating(user.id, round.id, tracks[1]!.id)).toBe('up');

    // Play falls back to waking a device when none is active.
    spotify.noActiveDevice = true;
    spotify.devices = [{ id: 'phone', name: 'Phone', type: 'Smartphone', isActive: false, isRestricted: false }];
    const play = await app.request('/api/player/play', { method: 'POST', headers, body: JSON.stringify({ roundId: round.id, position: 1 }) });
    expect(play.status).toBe(200);
    expect(spotify.plays.at(-1)).toEqual({ contextUri: 'spotify:playlist:p1', offsetPosition: 1, deviceId: 'phone' });

    spotify.devices = [];
    const noDevice = await app.request('/api/player/play', { method: 'POST', headers, body: JSON.stringify({ roundId: round.id }) });
    expect(noDevice.status).toBe(409);
    expect(((await noDevice.json()) as { error: string }).error).toBe('no_device');
  });
});

describe('config', () => {
  it('derives the public URL from Railway and reports every missing value', () => {
    const c = loadConfig({ SPOTIFY_CLIENT_ID: 'a', SPOTIFY_CLIENT_SECRET: 'b', SESSION_SECRET: 'y'.repeat(32), RAILWAY_PUBLIC_DOMAIN: 'clotho.up.railway.app' });
    expect(c.spotify.redirectUri).toBe('https://clotho.up.railway.app/auth/callback');
    expect(c.llm.provider).toBe('anthropic');
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/SESSION_SECRET[\s\S]*SPOTIFY_CLIENT_ID[\s\S]*SPOTIFY_CLIENT_SECRET/);
  });

  it('picks the provider-specific key when LLM_API_KEY is unset', () => {
    const c = loadConfig({ SPOTIFY_CLIENT_ID: 'a', SPOTIFY_CLIENT_SECRET: 'b', LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'or-key', LLM_MODEL: 'm' });
    expect(c.llm.apiKey).toBe('or-key');
  });
});

describe('skip tracker', () => {
  it('does not count a track as skipped when the listener starts a new round', async () => {
    const { repo, tracks, tracker } = setup();
    const user = repo.upsertUser('u', 'U', { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 });
    const seed = repo.createThread({ userId: user.id, parentId: null, name: 'S', kind: 'Seed', status: 'seed' });
    const round = repo.createRound(seed.id, 'seed');
    repo.setRoundTracks(round.id, tracks.map((t) => ({ track: t, why: '' })));
    tracker.observe(user.id, { isPlaying: true, progressMs: 2_000, track: tracks[0] }, round.id);
    tracker.forget(user.id);
    tracker.observe(user.id, { isPlaying: true, progressMs: 0, track: tracks[1] }, round.id);
    expect(repo.getRating(user.id, round.id, tracks[0]!.id)).toBeNull();
  });
});

describe('Liked Songs sync', () => {
  async function ready() {
    const env = setup();
    const jar = await signIn(env.app);
    const headers = { cookie: jar.header(), 'x-clotho': '1', 'content-type': 'application/json' };
    const user = env.repo.getUserBySpotifyId('listener')!;
    const seed = env.repo.createThread({ userId: user.id, parentId: null, name: 'S', kind: 'Seed', status: 'seed' });
    const round = env.repo.createRound(seed.id, 'seed');
    env.repo.setRoundTracks(round.id, env.tracks.map((t) => ({ track: t, why: '' })));
    const rate = async (i: number, value: 'up' | 'down' | null) => {
      const res = await env.app.request('/api/ratings', { method: 'POST', headers, body: JSON.stringify({ roundId: round.id, trackId: env.tracks[i]!.id, value }) });
      expect(res.status).toBe(200);
      await env.library.flush();
    };
    return { ...env, user, headers, rate };
  }

  it('saves a liked song and removes it again when un-liked', async () => {
    const { spotify, tracks, rate } = await ready();
    await rate(0, 'up');
    expect(spotify.library.has(tracks[0]!.uri)).toBe(true);
    await rate(0, 'down');
    expect(spotify.library.has(tracks[0]!.uri)).toBe(false);
    expect(spotify.libraryCalls).toEqual([`save ${tracks[0]!.uri}`, `remove ${tracks[0]!.uri}`]);
  });

  it('never removes a song that was in Liked Songs before Clotho', async () => {
    const { spotify, tracks, rate } = await ready();
    spotify.library.add(tracks[1]!.uri);
    await rate(1, 'up');
    await rate(1, null);
    expect(spotify.library.has(tracks[1]!.uri)).toBe(true);
    expect(spotify.libraryCalls).toEqual([]);
  });

  it('saves but never removes when Spotify cannot say what was already saved', async () => {
    const { spotify, tracks, rate } = await ready();
    spotify.containsFails = true;
    await rate(2, 'up');
    await rate(2, null);
    expect(spotify.libraryCalls).toEqual([`save ${tracks[2]!.uri}`]);
  });

  it('asks older sign-ins to reconnect and leaves the library alone until then', async () => {
    const { spotify, repo, user, headers, rate } = await ready();
    repo.saveTokens(user.id, { ...repo.getUser(user.id)!.tokens, scope: 'user-read-playback-state playlist-modify-private' });
    const me = (await (await setupApp(repo, spotify).request('/api/me', { headers })).json()) as { needsReconnect: boolean };
    expect(me.needsReconnect).toBe(true);
    await rate(0, 'up');
    expect(spotify.libraryCalls).toEqual([]);
  });
});

function setupApp(repo: Repo, spotify: InstanceType<typeof import('./fakes.js').FakeSpotify>) {
  const tracker = new SkipTracker(repo, { enabled: true, thresholdMs: 30_000 });
  const library = new LibrarySync(repo, () => spotify, { enabled: true, log: () => {} });
  return createApp({ config, repo, actions: new Actions(repo), spotifyFor: () => spotify, tracker, library });
}
