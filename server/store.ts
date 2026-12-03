import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { summarize, type Thread, type ThreadSummary } from "../shared/protocol";
import { transaction } from "./database";

export interface StoredThread extends Thread {
  sdkSessionId?: string;
}

const columns = "id, ? AS workspaceId, title, status, updated_at AS updatedAt, agent";
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicThread(thread: StoredThread): Thread {
  return { ...summarize(thread), turns: thread.turns };
}

function toThread(row: Record<string, unknown>): StoredThread {
  const { turns, sdk_session_id, ...summary } = row;
  return {
    ...summary as unknown as ThreadSummary,
    sdkSessionId: typeof sdk_session_id === "string" ? sdk_session_id : undefined,
    turns: JSON.parse(String(turns)),
  };
}

export async function openThreadStore(database: DatabaseSync, appRoot: string, workspace: string, workspaceId: string) {
  const startedAt = Date.now();
  console.info(`Workspace history initialization started workspaceId=${workspaceId}`);
  const list = database.prepare(`SELECT ${columns} FROM threads WHERE workspace = ? ORDER BY updated_at DESC`);
  const load = database.prepare(`SELECT ${columns}, turns, sdk_session_id FROM threads WHERE workspace = ? AND id = ?`);
  const interrupted = database.prepare(`SELECT ${columns}, turns, sdk_session_id FROM threads WHERE workspace = ? AND status = 'running'`);
  const insertSql = `INSERT INTO threads (workspace, id, title, status, updated_at, agent, sdk_session_id, turns) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
  const insertLegacy = database.prepare(`${insertSql} ON CONFLICT(workspace, id) DO NOTHING`);
  const upsert = database.prepare(`${insertSql} ON CONFLICT(workspace, id) DO UPDATE SET
    title = excluded.title, status = excluded.status, updated_at = excluded.updated_at,
    sdk_session_id = excluded.sdk_session_id, turns = excluded.turns WHERE threads.agent = excluded.agent`);

  function values(thread: StoredThread) {
    return [workspace, thread.id, thread.title, thread.status, thread.updatedAt, thread.agent ?? "claude", thread.sdkSessionId ?? null, JSON.stringify(thread.turns)] as const;
  }

  const key = createHash("sha256").update(workspace).digest("hex").slice(0, 20);
  const legacyDir = join(appRoot, ".zerok", key);
  const legacyThreads: StoredThread[] = [];
  if (existsSync(legacyDir)) {
    for (const file of await readdir(legacyDir)) {
      const id = file.slice(0, -5);
      if (!file.endsWith(".json") || !uuidPattern.test(id)) continue;
      try {
        const thread: StoredThread = JSON.parse(await readFile(join(legacyDir, file), "utf8"));
        if (thread.id === id && Array.isArray(thread.turns)) legacyThreads.push(thread);
      } catch (error) {
        const details = error instanceof SyntaxError ? new SyntaxError("Legacy task contains invalid JSON.") : error;
        console.error(`Workspace history could not read a legacy task workspaceId=${workspaceId} threadId=${id} elapsedMs=${Date.now() - startedAt}`, details);
      }
    }
  }

  let imported = 0;
  let stopped = 0;
  transaction(database, () => {
    for (const thread of legacyThreads) imported += Number(insertLegacy.run(...values(thread)).changes);
    for (const row of interrupted.all(workspaceId, workspace)) {
      const thread = toThread(row);
      const last = thread.turns.at(-1);
      if (last?.status === "running") {
        last.status = "stopped";
        last.error = "服务重启，上一轮已中断。";
        last.parts = last.parts.map((part) => part.kind === "tool" && part.status === "running"
          ? { ...part, status: "stopped" }
          : part);
      }
      thread.status = "stopped";
      stopped += Number(upsert.run(...values(thread)).changes);
    }
  });
  console.info(`Workspace history initialization finished workspaceId=${workspaceId} imported=${imported} stopped=${stopped} elapsedMs=${Date.now() - startedAt}`);

  return {
    get(id: string) {
      const row = load.get(workspaceId, workspace, id);
      return row && toThread(row);
    },
    list: () => list.all(workspaceId, workspace) as unknown as ThreadSummary[],
    save(thread: StoredThread) {
      if (Number(upsert.run(...values(thread)).changes) !== 1) throw new Error("Task is stored with a different agent framework.");
    },
  };
}
