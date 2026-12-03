import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDatabase(appRoot: string) {
  const dir = join(appRoot, ".zerok");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "zerok.sqlite");
  closeSync(openSync(path, "a", 0o600));
  const database = new DatabaseSync(path);
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY NOT NULL,
      path TEXT UNIQUE NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS threads (
      workspace TEXT NOT NULL,
      id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      agent TEXT NOT NULL DEFAULT 'claude' CHECK (agent IN ('claude', 'codex')),
      sdk_session_id TEXT,
      turns TEXT NOT NULL,
      PRIMARY KEY (workspace, id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS thread_history ON threads (workspace, updated_at DESC);

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      auth TEXT NOT NULL,
      models TEXT NOT NULL,
      api_key TEXT
    ) STRICT;

    CREATE TABLE IF NOT EXISTS sdk_transcript (
      seq INTEGER PRIMARY KEY,
      project_key TEXT NOT NULL,
      session_id TEXT NOT NULL,
      subpath TEXT NOT NULL,
      entry_uuid TEXT,
      entry TEXT NOT NULL,
      UNIQUE (project_key, session_id, subpath, entry_uuid)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sdk_transcript_order ON sdk_transcript (project_key, session_id, subpath, seq);
  `);
  if (!database.prepare("PRAGMA table_info(threads)").all().some(({ name }) => name === "agent")) {
    database.exec("ALTER TABLE threads ADD COLUMN agent TEXT NOT NULL DEFAULT 'claude' CHECK (agent IN ('claude', 'codex'))");
  }
  return database;
}

export function transaction(database: DatabaseSync, update: () => void) {
  database.exec("BEGIN");
  try {
    update();
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
