import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = Database.Database;

/**
 * Append-only list of migrations. Never edit a shipped entry; add a new one.
 * The index + 1 is stored in PRAGMA user_version.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    spotify_id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    token_expires_at INTEGER NOT NULL,
    scopes TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE threads (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES threads(id) ON DELETE CASCADE,
    root_id INTEGER,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    rationale TEXT NOT NULL DEFAULT '',
    prompt TEXT,
    color TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX threads_user ON threads(user_id);
  CREATE INDEX threads_parent ON threads(parent_id);

  CREATE TABLE rounds (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    playlist_id TEXT,
    playlist_uri TEXT,
    playlist_url TEXT,
    summary TEXT NOT NULL DEFAULT '',
    error TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (thread_id, number)
  );
  CREATE INDEX rounds_playlist_uri ON rounds(playlist_uri);

  CREATE TABLE tracks (
    id TEXT PRIMARY KEY,
    uri TEXT NOT NULL,
    name TEXT NOT NULL,
    artists TEXT NOT NULL,
    album TEXT NOT NULL DEFAULT '',
    release_date TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    image_url TEXT,
    url TEXT,
    norm_key TEXT NOT NULL
  );

  CREATE TABLE round_tracks (
    round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id),
    position INTEGER NOT NULL,
    why TEXT NOT NULL DEFAULT '',
    direction TEXT,
    PRIMARY KEY (round_id, track_id)
  );
  CREATE INDEX round_tracks_track ON round_tracks(track_id);

  CREATE TABLE ratings (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    value TEXT NOT NULL CHECK (value IN ('up', 'down')),
    source TEXT NOT NULL CHECK (source IN ('tap', 'skip')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, round_id, track_id)
  );

  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    track_id TEXT,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX notes_thread ON notes(thread_id);

  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id INTEGER,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX jobs_status ON jobs(status, id);
  `,
  // 2: songs Clotho saved to the user's Liked Songs (so un-liking only removes those).
  `
  CREATE TABLE library_saves (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track_id)
  );
  `,
  // 3: leads A/B test. ISRCs link Spotify tracks to MusicBrainz; each thread gets a
  // variant; rounds record how their picks fared; lookups are cached.
  `
  ALTER TABLE tracks ADD COLUMN isrc TEXT;
  ALTER TABLE threads ADD COLUMN variant TEXT;
  ALTER TABLE rounds ADD COLUMN leads_count INTEGER;
  ALTER TABLE rounds ADD COLUMN candidates INTEGER;
  ALTER TABLE rounds ADD COLUMN not_found INTEGER;
  ALTER TABLE rounds ADD COLUMN duplicates INTEGER;
  ALTER TABLE rounds ADD COLUMN build_ms INTEGER;
  CREATE TABLE lead_cache (
    key TEXT PRIMARY KEY,
    value TEXT,
    fetched_at INTEGER NOT NULL
  );
  `,
  // 4: songs already in the listener's Liked Songs. Picks found there are left out
  // of rounds but remembered as likes; tracks in older rounds get a flag.
  `
  ALTER TABLE round_tracks ADD COLUMN in_library INTEGER;
  ALTER TABLE rounds ADD COLUMN already_liked INTEGER;
  CREATE TABLE known_likes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    round_id INTEGER,
    track_id TEXT NOT NULL REFERENCES tracks(id),
    direction TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, track_id)
  );
  CREATE INDEX known_likes_thread ON known_likes(thread_id);
  `,
];

export function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]!);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
}

export function openDatabase(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}
