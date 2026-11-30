import { serve } from '@hono/node-server';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, loadConfig } from './config.js';
import { Actions } from './curator/actions.js';
import { Curator, friendlyError } from './curator/curator.js';
import { openDatabase } from './db/index.js';
import { Repo } from './db/repo.js';
import { createApp } from './http/app.js';
import { JobQueue } from './jobs/queue.js';
import { gatherLeads } from './leads/leads.js';
import { LastFm } from './leads/lastfm.js';
import { MusicBrainz } from './leads/musicbrainz.js';
import { createProviderFromSettings } from './llm/index.js';
import { SkipTracker } from './player/tracker.js';
import { SpotifyClient } from './spotify/client.js';
import { LibrarySync } from './spotify/library.js';

function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const db = openDatabase(config.databasePath);
  const repo = new Repo(db);
  const llm = createProviderFromSettings(config.llm);
  const creds = { ...config.spotify };

  const spotifyFor = (userId: number) =>
    new SpotifyClient(creds, {
      get: () => {
        const user = repo.getUser(userId);
        if (!user) throw new Error(`Unknown user ${userId}`);
        return user.tokens;
      },
      save: (tokens) => repo.saveTokens(userId, tokens),
    });

  const leadSources = {
    musicbrainz: config.leads.mode === 'off' ? undefined : new MusicBrainz(repo, { userAgent: config.leads.userAgent }),
    lastfm: config.leads.mode !== 'off' && config.leads.lastfmApiKey ? new LastFm(repo, { apiKey: config.leads.lastfmApiKey }) : undefined,
  };

  const curator = new Curator({
    repo,
    llm,
    spotifyFor,
    roundSize: config.curator.roundSize,
    seedSize: config.curator.seedSize,
    experimentMode: config.leads.mode,
    leadsFor: (thread) =>
      gatherLeads(repo, thread, leadSources, { timeoutMs: config.leads.timeoutMs, log: (m) => console.log(`[leads] ${m}`) }),
  });

  const queue = new JobQueue(
    repo,
    {
      build_round: (job) => curator.buildRound(Number(job.payload.roundId)),
      grow: (job) => curator.grow(Number(job.payload.threadId)),
    },
    { concurrency: config.jobConcurrency, describeError: friendlyError },
  );

  const here = dirname(fileURLToPath(import.meta.url));
  const app = createApp({
    config,
    repo,
    actions: new Actions(repo),
    spotifyFor,
    tracker: new SkipTracker(repo, config.skipDetection),
    library: new LibrarySync(repo, spotifyFor, { enabled: config.saveLikesToSpotify }),
    webDir: resolve(here, '../web'),
  });

  queue.start();
  const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
    console.log(
      `[clotho] listening on :${info.port} (${config.appUrl}); LLM ${llm.name}/${llm.model}; ` +
        `leads ${config.leads.mode} (MusicBrainz${leadSources.lastfm ? ' + Last.fm' : ''})`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[clotho] ${signal}: shutting down`);
    // Running jobs are requeued on the next start, so there's no need to wait for them.
    void queue.stop();
    server.close();
    setTimeout(() => {
      db.close();
      process.exit(0);
    }, 500).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
