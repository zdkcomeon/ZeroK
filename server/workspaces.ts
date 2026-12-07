import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { DirectoryListing, Workspace } from "../shared/protocol";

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

export async function browseDirectories(input: unknown): Promise<DirectoryListing | undefined> {
  const path = await workspacePath(input === undefined ? homedir() : input);
  if (!path) return undefined;

  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch (error) {
    if (inaccessiblePathCodes.has((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }

  const directories = (await Promise.all(entries.map(async (entry) => {
    const entryPath = join(path, entry.name);
    if (entry.isDirectory()) return { name: entry.name, path: entryPath };
    if (!entry.isSymbolicLink()) return undefined;
    return await workspaceDirectory(entryPath) ? { name: entry.name, path: entryPath } : undefined;
  }))).filter((entry) => entry !== undefined);
  directories.sort((a, b) => Number(a.name.startsWith(".")) - Number(b.name.startsWith("."))
    || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));

  let roots = [parse(path).root];
  if (process.platform === "win32") {
    const candidates = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`);
    roots = (await Promise.all(candidates.map(async (root) => await workspaceDirectory(root) ? root : undefined)))
      .filter((root) => root !== undefined);
  }
  const parent = dirname(path);
  return { path, parent: parent === path ? null : parent, roots, directories };
}

export function openWorkspaceStore(database: DatabaseSync, defaultPath: string) {
  const insert = database.prepare("INSERT INTO workspaces (id, path) VALUES (?, ?) ON CONFLICT(path) DO NOTHING");
  const byPath = database.prepare("SELECT id, path FROM workspaces WHERE path = ?");
  const byId = database.prepare("SELECT id, path FROM workspaces WHERE id = ?");
  const listSql = database.prepare("SELECT id, path FROM workspaces ORDER BY path <> ?, rowid");
  const removeWorkspace = database.prepare("DELETE FROM workspaces WHERE id = ?");
  const removeThreads = database.prepare("DELETE FROM threads WHERE workspace = ?");

  function register(path: string) {
    insert.run(randomUUID(), path);
    return byPath.get(path) as RegisteredWorkspace;
  }

  function list() {
    return listSql.all(defaultPath) as RegisteredWorkspace[];
  }

  function ensureDefault() {
    const existing = list();
    if (existing.length > 0) return existing[0];
    // Only bootstrap the default directory when the store is empty (first launch or用户清空了全部工作区).
    return register(defaultPath);
  }

  // Persist user removals across restarts: do not re-register defaultPath if other workspaces remain.
  let defaultWorkspace = ensureDefault();
  const previous = database.prepare("SELECT DISTINCT workspace FROM threads WHERE workspace NOT IN (SELECT path FROM workspaces)").all();
  for (const { workspace } of previous) {
    register(String(workspace));
  }
  defaultWorkspace = byId.get(defaultWorkspace.id) as RegisteredWorkspace | undefined ?? ensureDefault();

  return {
    get defaultWorkspace() {
      return defaultWorkspace;
    },
    register,
    get: (id: string) => byId.get(id) as RegisteredWorkspace | undefined,
    list,
    remove(ids: string[]) {
      const removed: RegisteredWorkspace[] = [];
      for (const id of ids) {
        const workspace = byId.get(id) as RegisteredWorkspace | undefined;
        if (!workspace) continue;
        removeThreads.run(workspace.path);
        removeWorkspace.run(id);
        removed.push(workspace);
      }
      if (removed.length === 0) return removed;
      defaultWorkspace = ensureDefault();
      return removed;
    },
  };
}

async function gitChangeSummary(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await exec("git", ["diff", "--numstat", "HEAD"], { cwd, timeout: 2_500 });
    let added = 0;
    let deleted = 0;
    for (const line of stdout.split("\n")) {
      if (!line.trim()) continue;
      const [plus, minus] = line.split("\t");
      if (plus === "-" || minus === "-") continue;
      added += Number(plus) || 0;
      deleted += Number(minus) || 0;
    }
    if (!added && !deleted) return null;
    return `+${added} -${deleted}`;
  } catch {
    return null;
  }
}

export async function describeWorkspace({ id, path }: RegisteredWorkspace): Promise<Workspace> {
  let branch: string | null = null;
  let changeSummary: string | null = null;
  try {
    if (await workspaceDirectory(path) === path) {
      const { stdout } = await exec("git", ["branch", "--show-current"], { cwd: path, timeout: 2_000 });
      branch = stdout.trim() || "detached HEAD";
      changeSummary = await gitChangeSummary(path);
    }
  } catch {
    // History remains available when Git or the directory cannot be reached.
  }
  return { id, name: basename(path) || path, path, branch, changeSummary };
}
