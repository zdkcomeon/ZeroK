import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { Workspace } from "../shared/protocol";

type RegisteredWorkspace = Pick<Workspace, "id" | "path">;

const exec = promisify(execFile);
const inaccessiblePathCodes = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP", "ENAMETOOLONG"]);

export async function workspaceDirectory(path: string) {
  try {
    const canonical = await realpath(path);
    return (await stat(canonical)).isDirectory() ? canonical : undefined;
  } catch (error) {
    if (inaccessiblePathCodes.has((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

export async function workspacePath(input: unknown) {
  if (typeof input !== "string" || input.includes("\0")) return undefined;
  const path = input.startsWith("~/") ? `${homedir()}/${input.slice(2)}` : input;
  return isAbsolute(path) ? workspaceDirectory(path) : undefined;
}

export function openWorkspaceStore(database: DatabaseSync, defaultPath: string) {
  const insert = database.prepare("INSERT INTO workspaces (id, path) VALUES (?, ?) ON CONFLICT(path) DO NOTHING");
  const byPath = database.prepare("SELECT id, path FROM workspaces WHERE path = ?");
  const byId = database.prepare("SELECT id, path FROM workspaces WHERE id = ?");
  const list = database.prepare("SELECT id, path FROM workspaces ORDER BY path <> ?, rowid");

  function register(path: string) {
    insert.run(randomUUID(), path);
    return byPath.get(path) as RegisteredWorkspace;
  }

  const defaultWorkspace = register(defaultPath);
  const previous = database.prepare("SELECT DISTINCT workspace FROM threads WHERE workspace NOT IN (SELECT path FROM workspaces)").all();
  for (const { workspace } of previous) {
    register(String(workspace));
  }

  return {
    defaultWorkspace,
    register,
    get: (id: string) => byId.get(id) as RegisteredWorkspace | undefined,
    list: () => list.all(defaultPath) as RegisteredWorkspace[],
  };
}

export async function describeWorkspace({ id, path }: RegisteredWorkspace): Promise<Workspace> {
  let branch: string | null = null;
  try {
    if (await workspaceDirectory(path) === path) {
      const { stdout } = await exec("git", ["branch", "--show-current"], { cwd: path, timeout: 2_000 });
      branch = stdout.trim() || "detached HEAD";
    }
  } catch {
    // History remains available when Git or the directory cannot be reached.
  }
  return { id, name: basename(path) || path, path, branch, hasApiKey: Boolean(process.env.ANTHROPIC_API_KEY?.trim()) };
}
