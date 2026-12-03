import type { SessionStore, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import type { DatabaseSync } from "node:sqlite";
import { transaction } from "./database";

export function createSessionStore(database: DatabaseSync): SessionStore {
  const append = database.prepare(`
    INSERT INTO sdk_transcript (project_key, session_id, subpath, entry_uuid, entry)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (project_key, session_id, subpath, entry_uuid) DO NOTHING
  `);
  const load = database.prepare(`
    SELECT entry FROM sdk_transcript WHERE project_key = ? AND session_id = ? AND subpath = ?
    ORDER BY seq
  `);
  const subkeys = database.prepare(`
    SELECT DISTINCT subpath FROM sdk_transcript WHERE project_key = ? AND session_id = ? AND subpath <> ''
  `);
  return {
    async append({ projectKey, sessionId, subpath = "" }, entries) {
      transaction(database, () => {
        for (const entry of entries) {
          append.run(projectKey, sessionId, subpath, entry.uuid ?? null, JSON.stringify(entry));
        }
      });
    },
    async load({ projectKey, sessionId, subpath = "" }) {
      const rows = load.all(projectKey, sessionId, subpath);
      return rows.length ? rows.map(({ entry }) => JSON.parse(String(entry)) as SessionStoreEntry) : null;
    },
    async listSubkeys({ projectKey, sessionId }) {
      return subkeys.all(projectKey, sessionId).map(({ subpath }) => String(subpath));
    },
  };
}
