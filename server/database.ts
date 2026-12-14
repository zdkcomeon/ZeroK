import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openDatabase(dataRoot: string) {
  const dir = join(dataRoot, ".zerok");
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
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
      pinned_at INTEGER,
      unread INTEGER NOT NULL DEFAULT 0 CHECK (unread IN (0, 1)),
      title_source TEXT NOT NULL DEFAULT 'prompt' CHECK (title_source IN ('prompt', 'auto', 'user')),
      PRIMARY KEY (workspace, id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS thread_history ON threads (workspace, archived, updated_at DESC);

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
  const threadColumns = database.prepare("PRAGMA table_info(threads)").all() as { name: string }[];
  if (!threadColumns.some(({ name }) => name === "agent")) {
    database.exec("ALTER TABLE threads ADD COLUMN agent TEXT NOT NULL DEFAULT 'claude' CHECK (agent IN ('claude', 'codex'))");
  }
  if (!threadColumns.some(({ name }) => name === "archived")) {
    database.exec("ALTER TABLE threads ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))");
  }
  if (!threadColumns.some(({ name }) => name === "pinned")) {
    database.exec("ALTER TABLE threads ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))");
  }
  if (!threadColumns.some(({ name }) => name === "pinned_at")) {
    database.exec("ALTER TABLE threads ADD COLUMN pinned_at INTEGER");
  }
  if (!threadColumns.some(({ name }) => name === "unread")) {
    database.exec("ALTER TABLE threads ADD COLUMN unread INTEGER NOT NULL DEFAULT 0 CHECK (unread IN (0, 1))");
  }
  if (!threadColumns.some(({ name }) => name === "title_source")) {
    database.exec("ALTER TABLE threads ADD COLUMN title_source TEXT NOT NULL DEFAULT 'prompt' CHECK (title_source IN ('prompt', 'auto', 'user'))");
  }
  if (!threadColumns.some(({ name }) => name === "ephemeral")) {
    database.exec("ALTER TABLE threads ADD COLUMN ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (ephemeral IN (0, 1))");
  }

  // 一次性提交任务不进会话列表；清掉已经落库的提交指令会话。
  const commitTasks = database.prepare("DELETE FROM threads WHERE ephemeral = 1 OR turns LIKE '%Skill「提交更改」%'").run();
  if (Number(commitTasks.changes) > 0) {
    console.info(`database.purged_commit_threads count=${commitTasks.changes}`);
  }

  // Codex SDK 已移除：一次性清掉历史 Codex 任务。
  const removed = database.prepare("DELETE FROM threads WHERE agent = 'codex'").run();
  if (Number(removed.changes) > 0) {
    console.info(`database.purged_codex_threads count=${removed.changes}`);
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
