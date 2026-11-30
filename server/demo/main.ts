/**
 * Offline demo: the real app and agent loop, wired to a simulated Spotify and
 * a stand-in model, preloaded with two example seeds. No credentials needed.
 *
 *   npm run demo   → http://127.0.0.1:3000
 */
import { serve } from '@hono/node-server';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { Actions } from '../curator/actions.js';
import { Curator, friendlyError } from '../curator/curator.js';
import { openDatabase } from '../db/index.js';
import { Repo } from '../db/repo.js';
import { createApp } from '../http/app.js';
import { JobQueue } from '../jobs/queue.js';
import { SkipTracker } from '../player/tracker.js';
import { LibrarySync } from '../spotify/library.js';
import { SPOTIFY_SCOPES } from '../spotify/auth.js';
import { DemoLLM, DemoSpotify } from './fakes.js';
import { findDemo } from './catalog.js';
import { plantDemoTree } from './seed.js';

const port = Number(process.env.PORT ?? 3000);
const config = loadConfig({
  PORT: String(port),
  APP_URL: `http://127.0.0.1:${port}`,
  SPOTIFY_CLIENT_ID: 'demo',
  SPOTIFY_CLIENT_SECRET: 'demo',
  SESSION_SECRET: 'demo-session-secret-not-for-production-use',
  LLM_PROVIDER: 'anthropic',
  ANTHROPIC_API_KEY: 'unused-in-demo',
  ROUND_SIZE: '8',
  SEED_SIZE: '10',
});

const repo = new Repo(openDatabase(':memory:'));
const spotify = new DemoSpotify();
const user = repo.upsertUser('demo', 'Demo listener', {
  accessToken: 'demo',
  refreshToken: 'demo',
  expiresAt: Date.now() + 10 * 365 * 86_400_000,
  scope: SPOTIFY_SCOPES.join(' '),
});
plantDemoTree(repo, spotify, user.id);
// Pretend the listener already loved a couple of these before Clotho.
for (const [artist, title] of [['Celso Piña', 'Cumbia sobre el Río'], ['Mulatu Astatke', 'Yèkèrmo Sèw'], ['Chicha Libre', 'Rica Chicha']] as const) {
  void spotify.saveToLibrary([findDemo(artist, title).uri]);
}

const curator = new Curator({
  repo,
  llm: new DemoLLM(() => repo.suggestedSet(user.id).keys),
  spotifyFor: () => spotify,
  roundSize: 8,
  seedSize: 10,
  experimentMode: 'ab',
  // No network in the demo: pretend lookups found a few connections.
  leadsFor: async () => ({ text: 'Leads from music databases (demo):\n- (offline demo; no real lookups)', count: 3 }),
});
const queue = new JobQueue(
  repo,
  { build_round: (j) => curator.buildRound(Number(j.payload.roundId)), grow: (j) => curator.grow(Number(j.payload.threadId)) },
  { concurrency: 2, describeError: friendlyError },
);

const here = dirname(fileURLToPath(import.meta.url));
const app = createApp({
  config,
  repo,
  actions: new Actions(repo),
  spotifyFor: () => spotify,
  tracker: new SkipTracker(repo, config.skipDetection),
  library: new LibrarySync(repo, () => spotify, { enabled: true }),
  webDir: resolve(here, '../../dist/web'),
  devLoginUserId: user.id,
});

queue.start();
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`[demo] Clotho demo on http://127.0.0.1:${port} (simulated Spotify, stand-in model)`);
});
