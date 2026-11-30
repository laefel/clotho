import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie';
import { z } from 'zod';
import type { PlayerDTO, ThreadDetail, TreeResponse } from '../api-types.js';
import type { AppConfig } from '../config.js';
import { ActionError, type Actions } from '../curator/actions.js';
import type { Repo, User } from '../db/repo.js';
import type { SkipTracker } from '../player/tracker.js';
import { buildAuthorizeUrl, exchangeCode, fetchProfile, missingScopes } from '../spotify/auth.js';
import type { LibrarySync } from '../spotify/library.js';
import { flagLibraryTracks } from '../spotify/libraryFlags.js';
import { experimentStats } from '../experiment.js';
import { SpotifyError, type SpotifyApi, type SpotifyDevice } from '../spotify/types.js';

export interface AppDeps {
  config: AppConfig;
  repo: Repo;
  actions: Actions;
  spotifyFor(userId: number): SpotifyApi;
  tracker: SkipTracker;
  library: LibrarySync;
  /** Built web app (dist/web); omitted in development and tests. */
  webDir?: string;
  fetchImpl?: typeof fetch;
  /** Offline demo only: /auth/login signs this user in without Spotify. */
  devLoginUserId?: number;
}

type Env = { Variables: { user: User } };

const SESSION_COOKIE = 'clotho_session';
const STATE_COOKIE = 'clotho_oauth_state';
const SESSION_MAX_AGE = 60 * 60 * 24 * 90;

const SeedBody = z.object({ prompt: z.string() });
const NoteBody = z.object({ text: z.string(), trackId: z.string().nullish() });
const RatingBody = z.object({ roundId: z.number().int(), trackId: z.string().min(1), value: z.enum(['up', 'down']).nullable() });
const PlayBody = z.object({ roundId: z.number().int(), position: z.number().int().min(0).optional() });
const THREAD_ACTIONS = ['deeper', 'widen', 'follow', 'dismiss', 'pause', 'drop', 'revive', 'retry'] as const;

function pickDevice(devices: SpotifyDevice[]): SpotifyDevice | undefined {
  const usable = devices.filter((d) => d.id && !d.isRestricted);
  return usable.find((d) => d.isActive) ?? usable.find((d) => d.type === 'Smartphone') ?? usable[0];
}

export function createApp(deps: AppDeps): Hono<Env> {
  const { config, repo, actions } = deps;
  const app = new Hono<Env>();
  const secret = config.sessionSecret;
  const cookieOptions = { httpOnly: true, secure: config.isProduction, sameSite: 'Lax' as const, path: '/' };
  const creds = { ...config.spotify };

  app.get('/healthz', (c) => c.json({ ok: true }));

  // Auth -------------------------------------------------------------------

  app.get('/auth/login', async (c) => {
    if (deps.devLoginUserId !== undefined) {
      await setSignedCookie(c, SESSION_COOKIE, String(deps.devLoginUserId), secret, { ...cookieOptions, maxAge: SESSION_MAX_AGE });
      return c.redirect('/');
    }
    const state = randomBytes(16).toString('hex');
    await setSignedCookie(c, STATE_COOKIE, state, secret, { ...cookieOptions, maxAge: 600 });
    return c.redirect(buildAuthorizeUrl(creds, state));
  });

  app.get('/auth/callback', async (c) => {
    const fail = (reason: string) => c.redirect(`/?login_error=${encodeURIComponent(reason)}`);
    const error = c.req.query('error');
    if (error) return fail(error);
    const code = c.req.query('code');
    const state = c.req.query('state');
    const expected = await getSignedCookie(c, secret, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: '/' });
    if (!code || !state || !expected || state !== expected) return fail('state_mismatch');
    try {
      const tokens = await exchangeCode(creds, code, deps.fetchImpl);
      const profile = await fetchProfile(tokens.accessToken, deps.fetchImpl);
      if (config.spotify.allowedUsers.length && !config.spotify.allowedUsers.includes(profile.id)) return fail('not_allowed');
      const user = repo.upsertUser(profile.id, profile.displayName, tokens);
      await setSignedCookie(c, SESSION_COOKIE, String(user.id), secret, { ...cookieOptions, maxAge: SESSION_MAX_AGE });
      return c.redirect('/');
    } catch (err) {
      console.error('[auth] callback failed', err);
      return fail('spotify_error');
    }
  });

  app.post('/auth/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });

  // API --------------------------------------------------------------------

  const api = new Hono<Env>();

  api.use('*', async (c, next) => {
    // Mutations must carry a custom header, which cross-site forms can't send.
    if (c.req.method !== 'GET' && c.req.header('x-clotho') !== '1') {
      return c.json({ error: 'forbidden', message: 'Missing x-clotho header' }, 403);
    }
    const id = await getSignedCookie(c, secret, SESSION_COOKIE);
    const user = id ? repo.getUser(Number(id)) : undefined;
    if (!user) return c.json({ error: 'unauthenticated', message: 'Sign in with Spotify' }, 401);
    c.set('user', user);
    await next();
  });

  const me = (u: User) => ({
    id: u.id,
    displayName: u.displayName,
    needsReconnect: config.saveLikesToSpotify && missingScopes(u.tokens.scope).length > 0,
  });

  api.get('/me', (c) => c.json(me(c.get('user'))));

  api.get('/tree', (c) => {
    const u = c.get('user');
    const body: TreeResponse = { user: me(u), threads: repo.summarizeThreads(u.id) };
    return c.json(body);
  });

  api.get('/experiment', (c) => c.json(experimentStats(repo, c.get('user').id, config.leads.mode)));

  api.get('/threads/:id', (c) => {
    const u = c.get('user');
    const t = repo.getUserThread(u.id, Number(c.req.param('id')));
    if (!t) throw new ActionError('Thread not found', 404, 'not_found');
    const all = repo.summarizeThreads(u.id);
    const self = all.find((s) => s.id === t.id)!;
    const body: ThreadDetail = {
      thread: { ...self, prompt: t.prompt },
      path: repo.ancestors(t).map((a) => ({ id: a.id, name: a.name })),
      children: all.filter((s) => s.parentId === t.id),
      siblings: t.parentId === null ? [] : all.filter((s) => s.parentId === t.parentId && s.id !== t.id),
      rounds: repo
        .listRounds(t.id)
        .reverse()
        .map((r) => repo.roundDetail(r, u.id)),
      notes: repo.notesFor(t),
      knownLikes: repo.knownLikesFor(t),
    };
    // Mark older tracks that were already in Liked Songs; the next refresh shows them.
    if (repo.uncheckedRoundTracks([t.id]).length) {
      flagLibraryTracks(repo, deps.spotifyFor(u.id), u.id, [t.id]).catch((err) => console.log(`[library] flagging failed: ${String(err)}`));
    }
    return c.json(body);
  });

  api.post('/seeds', async (c) => {
    const { prompt } = SeedBody.parse(await c.req.json());
    const seed = actions.startSeed(c.get('user').id, prompt);
    return c.json({ threadId: seed.id }, 201);
  });

  api.post('/threads/:id/notes', async (c) => {
    const { text, trackId } = NoteBody.parse(await c.req.json());
    const id = actions.addNote(c.get('user').id, Number(c.req.param('id')), text, trackId);
    return c.json({ id }, 201);
  });

  api.post('/threads/:id/:action', (c) => {
    const action = c.req.param('action') as (typeof THREAD_ACTIONS)[number];
    if (!THREAD_ACTIONS.includes(action)) return c.json({ error: 'not_found', message: 'Unknown action' }, 404);
    actions[action](c.get('user').id, Number(c.req.param('id')));
    return c.json({ ok: true });
  });

  api.delete('/notes/:id', (c) => {
    const ok = repo.deleteNote(c.get('user').id, Number(c.req.param('id')));
    return ok ? c.body(null, 204) : c.json({ error: 'not_found', message: 'Note not found' }, 404);
  });

  api.post('/ratings', async (c) => {
    const u = c.get('user');
    const { roundId, trackId, value } = RatingBody.parse(await c.req.json());
    const round = repo.getRound(roundId);
    const thread = round ? repo.getUserThread(u.id, round.threadId) : undefined;
    if (!round || !thread || !repo.roundHasTrack(roundId, trackId)) throw new ActionError('Track not found in that round', 404, 'not_found');
    const previous = repo.getRating(u.id, roundId, trackId);
    repo.setRating(u.id, roundId, trackId, value, 'tap');
    // Mirror into Spotify Liked Songs in the background; the tap shouldn't wait on Spotify.
    void deps.library.onRatingChange(u.id, trackId, previous, value);
    return c.json({ ok: true });
  });

  // Player -------------------------------------------------------------------

  api.get('/player', async (c) => {
    const u = c.get('user');
    const state = await deps.spotifyFor(u.id).getPlayback();
    let round = undefined as ReturnType<Repo['getRound']>;
    if (state?.track) {
      if (state.contextUri) round = repo.findRoundByPlaylistUri(u.id, state.contextUri);
      if (!round || !repo.roundHasTrack(round.id, state.track.id)) round = repo.findRoundForTrack(u.id, state.track.id);
    }
    deps.tracker.observe(u.id, state, round?.id ?? null);
    const thread = round ? repo.getThread(round.threadId) : undefined;
    const body: PlayerDTO = {
      active: !!state?.track,
      isPlaying: state?.isPlaying ?? false,
      progressMs: state?.progressMs ?? 0,
      device: state?.device ? { name: state.device.name, type: state.device.type } : null,
      track: state?.track
        ? {
            id: state.track.id,
            name: state.track.name,
            artists: state.track.artists,
            imageUrl: state.track.imageUrl ?? null,
            durationMs: state.track.durationMs,
          }
        : null,
      match:
        round && thread && state?.track
          ? {
              roundId: round.id,
              threadId: thread.id,
              threadName: thread.name,
              color: thread.color,
              rating: repo.getRating(u.id, round.id, state.track.id),
            }
          : null,
    };
    return c.json(body);
  });

  api.post('/player/play', async (c) => {
    const u = c.get('user');
    const { roundId, position = 0 } = PlayBody.parse(await c.req.json());
    const round = repo.getRound(roundId);
    if (!round || !repo.getUserThread(u.id, round.threadId)) throw new ActionError('Round not found', 404, 'not_found');
    const tracks = repo.roundTracks(round.id, u.id);
    if (!tracks.length) throw new ActionError('This round has no tracks yet', 409, 'busy');
    const spotify = deps.spotifyFor(u.id);
    deps.tracker.forget(u.id);
    const options = round.playlistUri
      ? { contextUri: round.playlistUri, offsetPosition: Math.min(position, tracks.length - 1) }
      : { uris: tracks.slice(position).map((t) => t.uri) };
    try {
      await spotify.play(options);
    } catch (err) {
      if (!(err instanceof SpotifyError) || err.status !== 404) throw err;
      // No active device: wake one up if Spotify can see any.
      const device = pickDevice(await spotify.getDevices());
      if (!device?.id) throw new ActionError('Open Spotify on your phone (or any device), then try again.', 409, 'no_device');
      await spotify.play({ ...options, deviceId: device.id });
    }
    return c.json({ ok: true });
  });

  api.post('/player/:command', async (c) => {
    const spotify = deps.spotifyFor(c.get('user').id);
    const command = c.req.param('command');
    if (command === 'pause') await spotify.pause();
    else if (command === 'resume') await spotify.play({});
    else if (command === 'next') await spotify.next();
    else if (command === 'previous') await spotify.previous();
    else return c.json({ error: 'not_found', message: 'Unknown player command' }, 404);
    return c.json({ ok: true });
  });

  app.route('/api', api);

  // Errors -------------------------------------------------------------------

  app.onError((err, c: Context) => {
    if (err instanceof ActionError) return c.json({ error: err.code, message: err.message }, err.status);
    if (err instanceof z.ZodError) return c.json({ error: 'bad_request', message: z.prettifyError(err) }, 400);
    if (err instanceof SyntaxError) return c.json({ error: 'bad_request', message: 'Invalid JSON body' }, 400);
    if (err instanceof SpotifyError) {
      if (err.status === 404) return c.json({ error: 'no_device', message: 'Open Spotify on your phone (or any device), then try again.' }, 409);
      if (err.status === 403) {
        return c.json({ error: 'spotify_forbidden', message: 'Spotify refused that. Playback control needs Spotify Premium.' }, 403);
      }
      if (err.status === 401 || err.reason === 'token') {
        return c.json({ error: 'spotify_auth', message: 'Your Spotify sign-in expired. Sign in again.' }, 401);
      }
      return c.json({ error: 'spotify_error', message: err.message }, 502);
    }
    console.error('[http] unhandled error', err);
    return c.json({ error: 'internal', message: 'Something went wrong' }, 500);
  });

  // Web app --------------------------------------------------------------------

  if (deps.webDir && existsSync(deps.webDir)) {
    const root = relative(process.cwd(), deps.webDir) || '.';
    app.use('/assets/*', async (c, next) => {
      await next();
      c.header('cache-control', 'public, max-age=31536000, immutable');
    });
    app.use('/*', serveStatic({ root }));
    app.get('*', serveStatic({ root, path: 'index.html' }));
  }

  return app;
}
