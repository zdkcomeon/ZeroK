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
