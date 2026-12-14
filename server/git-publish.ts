import { execFile } from "node:child_process";
import { open, realpath } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { GitFileChange, GitPublishResult, GitStatus } from "../shared/protocol";
import type { openProviderStore } from "./providers";

type ProviderStore = ReturnType<typeof openProviderStore>;
type StoredProvider = NonNullable<ReturnType<ProviderStore["get"]>>;

const exec = promisify(execFile);
const secretPath = /(^|\/)(\.env($|\.)|\.zerok(\/|$)|credentials\.json$|secrets\.json$|auth\.json$|id_rsa$|id_ed25519$|.+\.(pem|key|p12|pfx)$)/i;
const emptyStatus: GitStatus = { branch: null, added: 0, deleted: 0, files: [] };

function git(args: string[], cwd: string, timeout = 8_000) {
  return exec("git", args, { cwd, timeout, maxBuffer: 8_000_000, encoding: "utf8" });
}

function gitErrorText(error: unknown) {
  if (!error || typeof error !== "object") return error instanceof Error ? error.message : String(error);
  const row = error as { stderr?: unknown; stdout?: unknown; message?: unknown };
  return [row.stderr, row.stdout, row.message].filter((part) => typeof part === "string" && part.trim()).join("\n");
}

function safeRelative(path: string) {
  return Boolean(path) && !path.startsWith("/") && !path.includes("\0") && !path.split(/[/\\]/).includes("..");
}

function changeStatus(code: string): GitFileChange["status"] {
  if (code.includes("?")) return "untracked";
  if (code.includes("D")) return "deleted";
  if (code.includes("A")) return "added";
  if (code.includes("R") || code.includes("C")) return "renamed";
  return "modified";
}

async function insideWorkspace(cwd: string, relPath: string) {
  if (!safeRelative(relPath)) return false;
  try {
    const root = await realpath(cwd);
    const file = await realpath(resolve(cwd, relPath));
    const rel = relative(root, file);
    return rel !== "" && !rel.startsWith("..") && !rel.includes("..");
  } catch {
    return relPath.split(/[/\\]/).every((part) => part !== ".." && part !== "");
  }
}

async function countNewLines(cwd: string, relPath: string) {
  if (!await insideWorkspace(cwd, relPath)) return 0;
  const handle = await open(resolve(cwd, relPath), "r").catch(() => undefined);
  if (!handle) return 0;
  try {
    const buf = Buffer.alloc(512 * 1024);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const slice = buf.subarray(0, bytesRead);
    if (slice.includes(0)) return 0;
    const text = slice.toString("utf8");
    if (!text) return 0;
    return text.split("\n").length;
  } finally {
    await handle.close();
  }
}

async function readPorcelain(cwd: string) {
  const { stdout } = await git(["status", "--porcelain=v1", "-z", "-uall"], cwd, 15_000);
  const parts = stdout.split("\0");
  const files: GitFileChange[] = [];
  const stagePaths: string[] = [];
  const excluded: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const entry = parts[index];
    if (!entry) continue;
    const code = entry.slice(0, 2);
    const first = entry.slice(3);
    const renamed = code.includes("R") || code.includes("C");
    const next = renamed ? parts[index + 1] ?? "" : "";
    if (renamed) index += 1;
    const path = renamed ? next : first;
    const paths = renamed ? [first, next] : [path];
    if (paths.some((item) => !safeRelative(item) || secretPath.test(item))) {
      if (path) excluded.push(path);
      continue;
    }
    files.push({ path, status: changeStatus(code) });
    stagePaths.push(...paths);
  }
  return { files, excluded, stagePaths };
}

async function lineStats(cwd: string, files: GitFileChange[]) {
  let added = 0;
  let deleted = 0;
  try {
    const { stdout } = await git(["diff", "--numstat", "HEAD"], cwd, 15_000);
    for (const line of stdout.split("\n")) {
      if (!line.trim()) continue;
      const [plus, minus, path] = line.split("\t");
      if (!path || secretPath.test(path) || plus === "-" || minus === "-") continue;
      added += Number(plus) || 0;
      deleted += Number(minus) || 0;
    }
  } catch {
    // A repository without commits has no HEAD. Untracked files are counted below.
  }
  for (const file of files) {
    if (file.status !== "untracked") continue;
    added += await countNewLines(cwd, file.path);
  }
  return { added, deleted };
}

export async function readGitStatus(cwd: string): Promise<GitStatus> {
  try {
    const { stdout } = await git(["rev-parse", "--is-inside-work-tree"], cwd, 2_000);
    if (stdout.trim() !== "true") return emptyStatus;
  } catch {
    return emptyStatus;
  }
  try {
    const { stdout } = await git(["branch", "--show-current"], cwd, 2_000);
    const branch = stdout.trim() || "detached HEAD";
    const { files } = await readPorcelain(cwd);
    let stats = { added: 0, deleted: 0 };
    try {
      stats = files.length ? await lineStats(cwd, files) : stats;
    } catch (error) {
      console.warn("git_status.stats_failed", new Error(gitErrorText(error).slice(0, 200) || "git diff failed"));
    }
    return { branch, ...stats, files };
  } catch (error) {
    console.warn("git_status.failed", new Error(gitErrorText(error).slice(0, 200) || "git status failed"));
    return emptyStatus;
  }
}

function heuristicMessage(files: GitFileChange[], chinese: boolean) {
  const names = files.slice(0, 3).map((file) => file.path.split("/").pop() ?? file.path);
  const label = names.join(chinese ? "、" : ", ");
  const extra = files.length > 3 ? (chinese ? ` 等 ${files.length} 个文件` : ` and ${files.length - 3} more`) : "";
  const onlyNew = files.every((file) => file.status === "untracked" || file.status === "added");
  const onlyDeleted = files.every((file) => file.status === "deleted");
  if (chinese) {
    if (onlyNew) return `添加 ${label}${extra}`;
    if (onlyDeleted) return `删除 ${label}${extra}`;
    return `更新 ${label}${extra}`;
  }
  if (onlyNew) return `Add ${label}${extra}`;
  if (onlyDeleted) return `Remove ${label}${extra}`;
  return `Update ${label}${extra}`;
}

function cleanSubject(value: string) {
  const line = value
    .replace(/^[\s"'「」]+|[\s"'」]+$/g, "")
    .replace(/^(commit|subject|message)\s*[:：]\s*/i, "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean) ?? "";
  const chars = Array.from(line.replace(/\s+/g, " "));
  const subject = (chars.length > 72 ? chars.slice(0, 72).join("") : line).replace(/[。.!！]+$/u, "");
  if (!subject || subject.startsWith("-") || subject.length < 2) return "";
  return subject;
}

function authHeaders(provider: StoredProvider) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (provider.auth === "api-key" && provider.apiKey) headers["x-api-key"] = provider.apiKey;
  else if (provider.auth === "bearer" && provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  else if (provider.auth === "none") headers.authorization = "Bearer ollama";
  return headers;
}

async function recentSubjects(cwd: string) {
  try {
    const { stdout } = await git(["log", "-5", "--format=%s"], cwd, 2_000);
    return stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function diffSnippet(cwd: string, files: GitFileChange[]) {
  const tracked = files.filter((file) => file.status !== "untracked").map((file) => file.path);
  if (!tracked.length) return "";
  try {
    const { stdout } = await git(["diff", "--stat", "HEAD", "--", ...tracked.slice(0, 40)], cwd, 4_000);
    return stdout.slice(0, 6_000);
  } catch {
    return "";
  }
}

async function modelSubject(
  provider: StoredProvider,
  model: string,
  files: GitFileChange[],
  subjects: string[],
  diff: string,
) {
  const chinese = subjects.some((subject) => /[一-鿿]/u.test(subject)) || subjects.length === 0;
  const listing = files.slice(0, 40).map((file) => `${file.status} ${file.path}`).join("\n");
  const history = subjects.length ? subjects.map((subject) => `- ${subject}`).join("\n") : "（没有历史提交）";
  const startedAt = Date.now();
  console.info(`git_publish.message_request_started providerId=${provider.id} model=${model} files=${files.length}`);
  try {
    const response = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/v1/messages`, {
      method: "POST",
      headers: authHeaders(provider),
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model,
        max_tokens: 80,
        temperature: 0.2,
        system: "你根据代码变更写一行 Git 提交说明。只输出说明本身，不要引号、编号或解释。用祈使句，不超过 72 个字符。语言与最近提交一致；没有历史时用中文。不要写 Co-authored-by，不要提及密钥或 .env。",
        messages: [{
          role: "user",
          content: `最近提交：\n${history}\n\n变更文件：\n${listing}\n\n差异摘要：\n${diff || "（新文件未纳入 diff）"}\n\n请给出提交说明。优先使用${chinese ? "中文" : "英文"}。`,
        }],
      }),
    });
    const raw = await response.text();
    if (!response.ok) {
      console.warn(`git_publish.message_request_failed providerId=${provider.id} status=${response.status} elapsedMs=${Date.now() - startedAt}`);
      return "";
    }
    const parsed = JSON.parse(raw) as { content?: Array<{ type?: string; text?: string }> };
    const text = parsed.content?.filter((part) => part.type === "text").map((part) => part.text ?? "").join("") ?? "";
    const subject = cleanSubject(text);
    console.info(`git_publish.message_request_ok providerId=${provider.id} subjectLength=${subject.length} elapsedMs=${Date.now() - startedAt}`);
    return subject;
  } catch (error) {
    console.warn(`git_publish.message_request_error providerId=${provider.id} elapsedMs=${Date.now() - startedAt}`, error);
    return "";
  }
}

async function stageChanges(cwd: string, files: GitFileChange[], stagePaths: string[]) {
  const untracked = new Set(files.filter((file) => file.status === "untracked").map((file) => file.path));
  const tracked = stagePaths.filter((path) => !untracked.has(path));
  const fresh = stagePaths.filter((path) => untracked.has(path));
  try {
    for (let index = 0; index < tracked.length; index += 40) {
      await git(["add", "-f", "--", ...tracked.slice(index, index + 40)], cwd, 15_000);
    }
    for (let index = 0; index < fresh.length; index += 40) {
      await git(["add", "--", ...fresh.slice(index, index + 40)], cwd, 15_000);
    }
  } catch (error) {
    const detail = gitErrorText(error).replace(/\s+/g, " ").trim().slice(0, 180);
    throw new Error(detail ? `无法暂存当前更改：${detail}` : "无法暂存当前更改。");
  }
}

function explainPushError(error: unknown) {
  const text = gitErrorText(error);
  if (/authentication|could not read Username|403|401|Permission denied/i.test(text)) {
    return "推送需要远程仓库的登录权限，提交已保留在本地。";
  }
  if (/rejected|non-fast-forward|fetch first/i.test(text)) {
    return "远程分支有更新，未强行推送。提交已保留在本地。";
  }
  return "推送失败，提交已保留在本地。";
}

async function pushCurrent(cwd: string, branch: string) {
  if (!branch || branch === "detached HEAD") {
    return "当前是分离 HEAD，已提交但未推送。";
  }
  let hasUpstream = false;
  try {
    await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], cwd, 2_000);
    hasUpstream = true;
  } catch {
    hasUpstream = false;
  }
  if (hasUpstream) {
    await git(["push"], cwd, 60_000);
    return "";
  }
  const { stdout } = await git(["remote"], cwd, 2_000);
  if (!stdout.split("\n").map((line) => line.trim()).includes("origin")) {
    return "已提交，但没有可推送的远程仓库。";
  }
  await git(["push", "-u", "origin", "HEAD"], cwd, 60_000);
  return "";
}

export async function publishWorkspaceChanges(options: {
  cwd: string;
  push: boolean;
  provider?: StoredProvider;
  model?: string;
}): Promise<GitPublishResult> {
  const status = await readGitStatus(options.cwd);
  if (!status.branch) throw new Error("这个目录不是 Git 仓库，无法提交。");
  const { files, excluded, stagePaths } = await readPorcelain(options.cwd);
  const committable = [];
  const toStage: string[] = [];
  for (const file of files) {
    if (!await insideWorkspace(options.cwd, file.path)) continue;
    committable.push(file);
  }
  for (const path of stagePaths) {
    if (await insideWorkspace(options.cwd, path)) toStage.push(path);
  }
  if (!committable.length || !toStage.length) {
    throw new Error(excluded.length ? "当前更改都是敏感文件，已跳过，没有可提交的内容。" : "没有可提交的更改。");
  }

  const subjects = await recentSubjects(options.cwd);
  const chinese = subjects.some((subject) => /[一-鿿]/u.test(subject)) || subjects.length === 0;
  const diff = await diffSnippet(options.cwd, committable);
  const generated = options.provider && options.model
    ? await modelSubject(options.provider, options.model, committable, subjects, diff)
    : "";
  const message = generated || heuristicMessage(committable, chinese);
  await stageChanges(options.cwd, committable, toStage);
  try {
    await git(["commit", "-m", message], options.cwd, 30_000);
  } catch (error) {
    const text = gitErrorText(error);
    if (/user\.name|user\.email|tell me who you are/i.test(text)) {
      throw new Error("Git 还没有用户名或邮箱。请先配置 user.name 和 user.email。");
    }
    throw new Error("提交失败。请检查暂存内容和 Git 钩子。");
  }

  let pushed = false;
  let pushNote = "";
  if (options.push) {
    try {
      pushNote = await pushCurrent(options.cwd, status.branch);
      pushed = !pushNote;
    } catch (error) {
      pushNote = explainPushError(error);
    }
  }
  const skipped = excluded.length ? `已跳过 ${excluded.length} 个敏感文件。` : "";
  const summary = pushed
    ? `已提交并推送：${message}${skipped ? ` ${skipped}` : ""}`
    : options.push
      ? `${pushNote || "已提交，但未推送。"} ${skipped}`.trim()
      : `已提交：${message}${skipped ? ` ${skipped}` : ""}`;
  console.info(`git_publish.finished committed=1 pushed=${pushed ? 1 : 0} excluded=${excluded.length} messageLength=${message.length}`);
  return { message, committed: true, pushed, excluded, summary };
}
