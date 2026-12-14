import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express, { type ErrorRequestHandler, type Response } from "express";
import { attachmentsForStorage, normalizePromptAttachments } from "../shared/attachments";
import {
  availableModes, deriveSessionTitle, isThinkingEffort, maxPromptLength, modes, type Mode, type StreamEvent, type Turn,
} from "../shared/protocol";
import { runAgent, safeError } from "./agent";
import { buildContextUsage } from "./context-usage";
import { openDatabase } from "./database";
import { createInteractions, readDecision } from "./interactions";
import { normalizeMcpConfig, normalizeSkillsConfig } from "../shared/extensions";
import { allowlistPatternForApproval, evaluateToolPermission, normalizePermissionRules } from "../shared/permissions";
import { normalizeProfile } from "../shared/profile";
import { commitTaskPrompt } from "../shared/commit-task";
import { isGitPublishAction } from "../shared/preferences";
import { modelContextPolicy, modelThinkingEfforts } from "../shared/providers";
import { discoverExternalMcp, importDiscoveredMcp } from "./mcp-discover";
import { discoverExternalSkills, importDiscoveredSkills } from "./skills-discover";
import { migrateProvidersFromDatabase, openProviderStore, providerRoutes, providerRuntime } from "./providers";
import { createSessionStore } from "./session-store";
import { generateSessionTitle } from "./session-title";
import { openThreadStore, publicThread, uuidPattern, type StoredThread } from "./store";
import {
  readMcpConfig, readPermissionRules, readProfile, readSkillsConfig, readUiPreferences,
  writeMcpConfig, writePermissionRules, writeProfile, writeSkillsConfig, writeUiPreferences,
} from "./user-config";
import { attachConsole } from "./console";
import { publishWorkspaceChanges, readGitStatus } from "./git-publish";
import { browseDirectories, describeWorkspace, openWorkspaceStore, workspaceDirectory, workspacePath } from "./workspaces";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const dataRoot = process.env.ZEROK_DATA_DIR?.trim() || appRoot;
dotenv.config({ path: join(appRoot, ".env"), quiet: true });
dotenv.config({ path: join(dataRoot, ".env"), quiet: true });

const workspaceHint = process.env.AGENT_WORKSPACE?.trim() || ".";
const defaultPath = isAbsolute(workspaceHint) || workspaceHint.startsWith("~/")
  ? await workspacePath(workspaceHint)
  : await workspaceDirectory(resolve(appRoot, workspaceHint));
if (!defaultPath) throw new Error("AGENT_WORKSPACE 必须指向可访问的目录。");
const database = openDatabase(dataRoot);
migrateProvidersFromDatabase(dataRoot, database);
const workspaces = openWorkspaceStore(database, defaultPath);
const threadStores = new Map<string, ReturnType<typeof openThreadStore>>();
const providerStore = openProviderStore(dataRoot);
const sessionStore = createSessionStore(database);
const port = Number(process.env.PORT ?? 5173);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT 必须是有效端口。");
const host = "127.0.0.1";
const localHosts = new Set([`${host}:${port}`, `localhost:${port}`]);
if (port === 80) {
  localHosts.add(host);
  localHosts.add("localhost");
}

function threadStore(workspace: typeof workspaces.defaultWorkspace) {
  let store = threadStores.get(workspace.id);
  if (!store) {
    const startedAt = Date.now();
    store = openThreadStore(database, dataRoot, workspace.path, workspace.id).catch((error) => {
      threadStores.delete(workspace.id);
      console.error(`Workspace history initialization failed workspaceId=${workspace.id} elapsedMs=${Date.now() - startedAt}`, error);
      throw error;
    });
    threadStores.set(workspace.id, store);
  }
  return store;
}

function selectWorkspace(workspaceId: unknown, res: Response) {
  if (workspaceId === undefined) return workspaces.defaultWorkspace;
  const workspace = typeof workspaceId === "string" ? workspaces.get(workspaceId) : undefined;
  if (!workspace) {
    const requestedId = typeof workspaceId === "string" && uuidPattern.test(workspaceId) ? workspaceId : "invalid";
    console.warn(`Workspace selection failed workspaceId=${requestedId}`);
    res.status(404).json({ error: "找不到这个工作区。" });
  }
  return workspace;
}

const app = express();
const server = createServer(app);
app.disable("x-powered-by");
app.use((req, res, next) => {
  const authority = req.get("host") ?? "";
  const origin = req.get("origin");
  const allowedOrigin = !origin || origin === `http://${authority}` || origin === "null";
  if (!localHosts.has(authority) || !allowedOrigin) {
    res.status(403).json({ error: "请从本机的 ZeroK 页面访问。" });
    return;
  }
  res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
  next();
});

const api = express.Router();
app.use("/api", api);
api.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (["POST", "PUT"].includes(req.method) && !req.is("application/json")) {
    res.status(415).json({ error: "请求必须使用 JSON。" });
    return;
  }
  next();
});
api.use(express.json({ limit: "18mb" }));
api.use("/providers", providerRoutes(providerStore));

api.get("/preferences", (_req, res) => {
  res.json(readUiPreferences(dataRoot));
});
api.put("/preferences", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const body = req.body ?? {};
  if (typeof body !== "object" || Array.isArray(body)
    || (body.thinkingEffort !== undefined && !isThinkingEffort(body.thinkingEffort))
    || (body.gitPublishAction !== undefined && !isGitPublishAction(body.gitPublishAction))) {
    console.warn(`User preferences update rejected invalid parameters requestId=${requestId} elapsedMs=${Date.now() - startedAt}`);
    res.status(400).json({ error: "偏好设置参数无效。" });
    return;
  }
  try {
    const preferences = writeUiPreferences(dataRoot, body);
    console.info(`User preferences saved requestId=${requestId} theme=${preferences.theme} fontFamily=${preferences.fontFamily} fontSize=${preferences.fontSize} sidebarWidth=${preferences.sidebarWidth} thinkingEffort=${preferences.thinkingEffort} gitPublishAction=${preferences.gitPublishAction} elapsedMs=${Date.now() - startedAt}`);
    res.json(preferences);
  } catch (error) {
    console.error(`User preferences save failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

api.get("/permissions", (_req, res) => {
  res.json(readPermissionRules(dataRoot));
});

api.put("/permissions", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const permissions = normalizePermissionRules(req.body);
    writePermissionRules(dataRoot, permissions);
    console.info(`user_permissions.saved requestId=${requestId} allowlist=${permissions.allowlist.length} denylist=${permissions.denylist.length} elapsedMs=${Date.now() - startedAt}`);
    res.json(permissions);
  } catch (error) {
    console.error(`user_permissions.save_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.get("/profile", (_req, res) => {
  res.json(readProfile(dataRoot));
});
api.put("/profile", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const profile = normalizeProfile(req.body);
    writeProfile(dataRoot, profile);
    console.info(`user_profile.saved requestId=${requestId} nicknameLength=${profile.nickname.length} hasAvatar=${Boolean(profile.avatarDataUrl)} elapsedMs=${Date.now() - startedAt}`);
    res.json(profile);
  } catch (error) {
    console.error(`user_profile.save_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.get("/mcp", (_req, res) => {
  res.json(readMcpConfig(dataRoot));
});
api.put("/mcp", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const config = normalizeMcpConfig(req.body);
    writeMcpConfig(dataRoot, config);
    console.info(`user_mcp.saved requestId=${requestId} count=${config.servers.length} elapsedMs=${Date.now() - startedAt}`);
    res.json(config);
  } catch (error) {
    console.error(`user_mcp.save_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.get("/mcp/discover", (_req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const result = discoverExternalMcp(dataRoot);
    console.info(`mcp_discover.scanned requestId=${requestId} sources=${result.sources.length} servers=${result.servers.length} elapsedMs=${Date.now() - startedAt}`);
    res.json(result);
  } catch (error) {
    console.error(`mcp_discover.scan_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.post("/mcp/import", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const keys = Array.isArray(req.body?.keys)
      ? req.body.keys.filter((item: unknown): item is string => typeof item === "string" && item.trim().length > 0)
      : undefined;
    const result = importDiscoveredMcp(dataRoot, keys);
    console.info(`mcp_discover.import_ok requestId=${requestId} imported=${result.imported} skipped=${result.skipped} elapsedMs=${Date.now() - startedAt}`);
    res.json(result);
  } catch (error) {
    console.error(`mcp_discover.import_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.get("/skills", (_req, res) => {
  res.json(readSkillsConfig(dataRoot));
});
api.put("/skills", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const config = normalizeSkillsConfig(req.body);
    writeSkillsConfig(dataRoot, config);
    console.info(`user_skills.saved requestId=${requestId} mode=${config.mode} count=${config.skills.length} elapsedMs=${Date.now() - startedAt}`);
    res.json(config);
  } catch (error) {
    console.error(`user_skills.save_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.get("/skills/discover", (_req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const result = discoverExternalSkills(dataRoot);
    console.info(`skills_discover.scanned requestId=${requestId} sources=${result.sources.length} skills=${result.skills.length} elapsedMs=${Date.now() - startedAt}`);
    res.json(result);
  } catch (error) {
    console.error(`skills_discover.scan_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.post("/skills/import", (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const keys = Array.isArray(req.body?.keys)
      ? req.body.keys.filter((item: unknown): item is string => typeof item === "string" && item.trim().length > 0)
      : undefined;
    const result = importDiscoveredSkills(dataRoot, keys);
    console.info(`skills_discover.import_ok requestId=${requestId} imported=${result.imported} skipped=${result.skipped} linked=${result.linked} elapsedMs=${Date.now() - startedAt}`);
    res.json(result);
  } catch (error) {
    console.error(`skills_discover.import_failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

api.get("/directories", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  try {
    const listing = await browseDirectories(req.query.path);
    if (!listing) {
      console.warn(`Directory browsing could not open the directory requestId=${requestId} elapsedMs=${Date.now() - startedAt}`);
      res.status(400).json({ error: "无法访问该文件夹，请选择其他目录。" });
      return;
    }
    console.info(`Directory browsing loaded the directory requestId=${requestId} count=${listing.directories.length} elapsedMs=${Date.now() - startedAt}`);
    res.json(listing);
  } catch (error) {
    console.error(`Directory browsing failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

api.get("/workspaces", async (_req, res) => {
  res.json(await Promise.all(workspaces.list().map(describeWorkspace)));
});
api.post("/workspaces", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  console.info(`Workspace registration started requestId=${requestId}`);
  try {
    const path = await workspacePath(req.body?.path);
    if (!path) {
      console.warn(`Workspace registration rejected the directory requestId=${requestId} elapsedMs=${Date.now() - startedAt}`);
      res.status(400).json({ error: "请输入可访问的本机目录，支持绝对路径或以 ~/ 开头的路径。" });
      return;
    }
    const workspace = await describeWorkspace(workspaces.register(path));
    console.info(`Workspace registration finished requestId=${requestId} workspaceId=${workspace.id} elapsedMs=${Date.now() - startedAt}`);
    res.json(workspace);
  } catch (error) {
    console.error(`Workspace registration failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

api.post("/workspaces/remove", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids as unknown[] : [];
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === "string" && uuidPattern.test(id)))];
  console.info(`Workspace removal started requestId=${requestId} count=${ids.length}`);
  if (ids.length === 0) {
    console.warn(`Workspace removal rejected empty ids requestId=${requestId} elapsedMs=${Date.now() - startedAt}`);
    res.status(400).json({ error: "请选择要移除的工作区。" });
    return;
  }
  try {
    for (const id of ids) threadStores.delete(id);
    const removed = workspaces.remove(ids).map((workspace) => workspace.id);
    const remaining = await Promise.all(workspaces.list().map(describeWorkspace));
    console.info(`Workspace removal finished requestId=${requestId} removed=${removed.length} remaining=${remaining.length} elapsedMs=${Date.now() - startedAt}`);
    res.json({ removed, workspaces: remaining });
  } catch (error) {
    console.error(`Workspace removal failed requestId=${requestId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

api.get("/workspace", async (req, res) => {
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (workspace) res.json(await describeWorkspace(workspace));
});

api.get("/git/status", async (req, res) => {
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  res.json(await readGitStatus(workspace.path));
});

api.post("/git/publish", async (req, res) => {
  const workspace = selectWorkspace(req.body?.workspaceId, res);
  if (!workspace) return;
  const action = req.body?.action;
  if (action !== "commit" && action !== "commit-and-push") {
    res.status(400).json({ error: "请选择提交或提交并推送。" });
    return;
  }
  const providerId = typeof req.body?.providerId === "string" ? req.body.providerId : "";
  const model = typeof req.body?.model === "string" ? req.body.model : "";
  const provider = providerId ? providerStore.get(providerId) : undefined;
  try {
    const result = await publishWorkspaceChanges({
      cwd: workspace.path,
      push: action === "commit-and-push",
      provider: provider && model && provider.models.includes(model) ? provider : undefined,
      model: provider && model && provider.models.includes(model) ? model : undefined,
    });
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "无法提交当前更改。";
    console.warn(`git_publish.rejected workspaceId=${workspace.id} action=${action}`);
    res.status(400).json({ error: message.slice(0, 300) });
  }
});

api.get("/threads", async (req, res) => {
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const store = await threadStore(workspace);
  const archived = req.query.archived === "1" || req.query.archived === "true";
  res.json(store.list(archived));
});
api.post("/threads/archive", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids as unknown[] : [];
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === "string" && uuidPattern.test(id)))];
  const archived = req.body?.archived === true;
  console.info(`Task archive started requestId=${requestId} workspaceId=${workspace.id} count=${ids.length} archived=${archived}`);
  if (ids.length === 0) {
    console.warn(`Task archive rejected empty ids requestId=${requestId} elapsedMs=${Date.now() - startedAt}`);
    res.status(400).json({ error: archived ? "请选择要归档的任务。" : "请选择要恢复的任务。" });
    return;
  }
  if (req.body?.archived !== true && req.body?.archived !== false) {
    res.status(400).json({ error: "请指定 archived 为 true 或 false。" });
    return;
  }
  try {
    const store = await threadStore(workspace);
    if (archived && activeRun) {
      const running = ids.some((id) => store.get(id)?.status === "running");
      if (running) {
        res.status(409).json({ error: "运行中的任务无法归档，请先停止后再试。" });
        return;
      }
    }
    const threads = store.archive(ids, archived);
    console.info(`Task archive finished requestId=${requestId} workspaceId=${workspace.id} updated=${threads.length} elapsedMs=${Date.now() - startedAt}`);
    res.json({ updated: threads.map((thread) => thread.id), threads });
  } catch (error) {
    console.error(`Task archive failed requestId=${requestId} workspaceId=${workspace.id} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.post("/threads/remove", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids as unknown[] : [];
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === "string" && uuidPattern.test(id)))];
  console.info(`Task remove started requestId=${requestId} workspaceId=${workspace.id} count=${ids.length}`);
  if (ids.length === 0) {
    console.warn(`Task remove rejected empty ids requestId=${requestId} elapsedMs=${Date.now() - startedAt}`);
    res.status(400).json({ error: "请选择要删除的任务。" });
    return;
  }
  try {
    const store = await threadStore(workspace);
    if (activeRun) {
      const running = ids.some((id) => store.get(id)?.status === "running");
      if (running) {
        res.status(409).json({ error: "运行中的任务无法删除，请先停止后再试。" });
        return;
      }
    }
    const removed = store.remove(ids);
    console.info(`Task remove finished requestId=${requestId} workspaceId=${workspace.id} removed=${removed.length} elapsedMs=${Date.now() - startedAt}`);
    res.json({ removed });
  } catch (error) {
    console.error(`Task remove failed requestId=${requestId} workspaceId=${workspace.id} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});
api.get("/threads/:threadId", async (req, res) => {
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const store = await threadStore(workspace);
  const thread = store.get(req.params.threadId);
  if (!thread) {
    res.status(404).json({ error: "找不到这项任务。" });
    return;
  }
  res.json(publicThread(thread));
});

api.post("/threads/:threadId/update", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const { threadId } = req.params;
  if (!uuidPattern.test(threadId)) {
    res.status(400).json({ error: "任务 ID 无效。" });
    return;
  }
  const body = req.body ?? {};
  const patch: { title?: string; titleSource?: "auto" | "user"; pinned?: boolean; unread?: boolean } = {};
  if (Object.hasOwn(body, "title")) {
    if (typeof body.title !== "string") {
      res.status(400).json({ error: "标题必须是字符串。" });
      return;
    }
    const title = body.title.trim();
    if (!title || title.length > 200) {
      res.status(400).json({ error: "标题需为 1–200 个字符。" });
      return;
    }
    patch.title = title;
  }
  if (Object.hasOwn(body, "titleSource")) {
    if (body.titleSource !== "auto" && body.titleSource !== "user") {
      res.status(400).json({ error: "titleSource 仅支持 auto 或 user。" });
      return;
    }
    if (patch.title === undefined) {
      res.status(400).json({ error: "设置 titleSource 时必须同时提供 title。" });
      return;
    }
    patch.titleSource = body.titleSource;
  }
  if (Object.hasOwn(body, "pinned")) {
    if (body.pinned !== true && body.pinned !== false) {
      res.status(400).json({ error: "请指定 pinned 为 true 或 false。" });
      return;
    }
    patch.pinned = body.pinned;
  }
  if (Object.hasOwn(body, "unread")) {
    if (body.unread !== true && body.unread !== false) {
      res.status(400).json({ error: "请指定 unread 为 true 或 false。" });
      return;
    }
    patch.unread = body.unread;
  }
  if (patch.title === undefined && patch.pinned === undefined && patch.unread === undefined) {
    res.status(400).json({ error: "请至少提供 title、pinned 或 unread 之一。" });
    return;
  }
  console.info(`task_meta.update_started requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId}`);
  try {
    const store = await threadStore(workspace);
    const thread = store.update(threadId, patch);
    if (!thread) {
      res.status(404).json({ error: "找不到这项任务。" });
      return;
    }
    console.info(`task_meta.update_finished requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId} elapsedMs=${Date.now() - startedAt}`);
    res.json({ thread });
  } catch (error) {
    console.error(`task_meta.update_failed requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

/** 根据会话内容自动生成主题标题（优先模型，失败回退启发式）。 */
api.post("/threads/:threadId/auto-title", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const { threadId } = req.params;
  if (!uuidPattern.test(threadId)) {
    res.status(400).json({ error: "任务 ID 无效。" });
    return;
  }
  console.info(`task_title.auto_rename_started requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId}`);
  try {
    const store = await threadStore(workspace);
    const current = store.get(threadId);
    if (!current) {
      res.status(404).json({ error: "找不到这项任务。" });
      return;
    }
    const first = current.turns[0];
    const prompt = first?.prompt?.trim() ?? "";
    if (!prompt) {
      res.status(400).json({ error: "该会话还没有可用内容，无法自动重命名。" });
      return;
    }
    const reply = first.parts
      .filter((part) => part.kind === "text")
      .map((part) => part.text)
      .join("\n");
    const preferredTurn = [...current.turns].reverse().find((turn) => turn.providerId && turn.model) ?? first;
    const generated = await generateSessionTitle({
      providers: providerStore,
      parts: { prompt, reply },
      preferred: preferredTurn ? { providerId: preferredTurn.providerId, model: preferredTurn.model } : undefined,
      signal: AbortSignal.timeout(12_000),
    });
    const thread = store.update(threadId, { title: generated.title, titleSource: "auto" });
    if (!thread) {
      res.status(404).json({ error: "找不到这项任务。" });
      return;
    }
    console.info(`task_title.auto_rename_finished requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId} source=${generated.source} titleLength=${generated.title.length} elapsedMs=${Date.now() - startedAt}`);
    res.json({ thread, source: generated.source });
  } catch (error) {
    console.error(`task_title.auto_rename_failed requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

/** 估算会话上下文用量。providerId 和 model 须同时提供，省略时使用任务最后一轮的模型。 */
api.get("/context-usage", async (req, res) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const threadId = typeof req.query.threadId === "string" ? req.query.threadId : "";
  const draft = typeof req.query.draft === "string" ? req.query.draft.slice(0, maxPromptLength) : "";
  const { providerId: selectedProviderId, model: selectedModel } = req.query;
  if ((selectedModel !== undefined || selectedProviderId !== undefined)
    && (typeof selectedModel !== "string" || !selectedModel.trim() || typeof selectedProviderId !== "string" || !selectedProviderId.trim())) {
    res.status(400).json({ error: "查询上下文用量时须同时指定提供商和模型。" });
    return;
  }
  try {
    let thread;
    if (threadId) {
      if (!uuidPattern.test(threadId)) {
        res.status(400).json({ error: "任务 ID 无效。" });
        return;
      }
      const store = await threadStore(workspace);
      thread = store.get(threadId);
      if (!thread) {
        res.status(404).json({ error: "找不到这项任务。" });
        return;
      }
    }
    const lastTurn = thread?.turns.at(-1);
    const providerId = typeof selectedProviderId === "string" ? selectedProviderId : lastTurn?.providerId;
    const model = typeof selectedModel === "string" ? selectedModel : lastTurn?.model;
    const provider = providerId ? providerStore.get(providerId) : undefined;
    const windowTokens = provider && model && provider.models.includes(model) ? modelContextPolicy(provider, model).windowTokens : null;
    const report = buildContextUsage({
      dataRoot,
      workspaceId: workspace.id,
      workspacePath: workspace.path,
      thread: thread ? publicThread(thread) : undefined,
      draft,
      model,
      windowTokens,
    });
    console.info(`Context usage request finished requestId=${requestId} workspaceId=${workspace.id} threadId=${threadId || "-"} windowTokens=${windowTokens} percent=${report.percent} elapsedMs=${Date.now() - startedAt}`);
    res.json(report);
  } catch (error) {
    console.error(`Context usage request failed requestId=${requestId} workspaceId=${workspace.id} elapsedMs=${Date.now() - startedAt}`, error);
    throw error;
  }
});

let activeRun: {
  turnId: string;
  controller: AbortController;
  interactions: ReturnType<typeof createInteractions>;
} | undefined;

api.post("/threads/:threadId/turns", async (req, res) => {
  const workspace = selectWorkspace(req.query.workspaceId, res);
  if (!workspace) return;
  const { threadId } = req.params;
  const body = req.body ?? {};
  const promptRaw = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const attachments = normalizePromptAttachments(body.attachments, { requireData: true });
  const effort: unknown = body.effort;
  if (!uuidPattern.test(threadId)
    || typeof body.id !== "string" || !uuidPattern.test(body.id)
    || attachments === null
    || promptRaw.length > maxPromptLength
    || (!promptRaw && attachments.length === 0)
    || typeof body.mode !== "string" || !Object.hasOwn(modes, body.mode)
    || !availableModes.includes(body.mode as (typeof availableModes)[number])
    || (effort !== undefined && !isThinkingEffort(effort))) {
    res.status(400).json({ error: "任务参数无效，请检查输入与附件后重试。" });
    return;
  }
  const prompt = promptRaw || (attachments.length ? "请查看附件。" : "");
  const ephemeral = body.ephemeral === true;
  const commitAction = isGitPublishAction(body.commitAction) ? body.commitAction : undefined;
  if (ephemeral && !commitAction) {
    res.status(400).json({ error: "一次性提交任务需要指定提交或提交并推送。" });
    return;
  }
  const agentPrompt = ephemeral && commitAction ? commitTaskPrompt(commitAction) : prompt;
  const taskLog = `workspaceId=${workspace.id} threadId=${threadId} turnId=${body.id}`;
  const workspaceStartedAt = Date.now();
  console.info(`Task workspace validation started ${taskLog}`);
  const directory = await workspaceDirectory(workspace.path).catch((error) => {
    console.error(`Task workspace validation failed ${taskLog} elapsedMs=${Date.now() - workspaceStartedAt}`, error);
    throw error;
  });
  if (directory !== workspace.path) {
    console.warn(`Task workspace is unavailable ${taskLog} elapsedMs=${Date.now() - workspaceStartedAt}`);
    res.status(409).json({ error: "工作区目录已移动、删除或无法访问。请重新添加当前目录。" });
    return;
  }
  console.info(`Task workspace validation finished ${taskLog} elapsedMs=${Date.now() - workspaceStartedAt}`);
  const store = await threadStore(workspace);
  if (res.destroyed) return;
  if (activeRun) {
    res.status(409).json({ error: "当前已有任务运行，请等待它完成或停止后再发送。" });
    return;
  }
  const previous = store.get(threadId);
  const mode: Mode = body.mode;
  if (previous?.turns.some((turn) => turn.id === body.id)) {
    res.status(409).json({ error: "这条消息已发送，请刷新任务记录。" });
    return;
  }

  const providerId = typeof body.providerId === "string" ? body.providerId : "";
  const provider = providerId ? providerStore.get(providerId) : undefined;
  if (!providerId || typeof body.model !== "string" || !provider || !provider.models.includes(body.model)) {
    res.status(400).json({ error: "找不到该提供商或模型，请先在设置中添加并选择。" });
    return;
  }
  if (provider.auth !== "none" && !provider.apiKey) {
    res.status(503).json({ error: "该提供商缺少 API 密钥，请在「模型提供商」中完成配置。" });
    return;
  }
  const model = body.model;
  if (effort !== undefined && !modelThinkingEfforts(provider.baseUrl, model).includes(effort)) {
    console.warn(`Task rejected an unsupported model effort ${taskLog} providerId=${providerId} model=${model} effort=${effort}`);
    res.status(400).json({ error: "当前模型不支持这个思考档位，请重新选择。" });
    return;
  }
  const runtime = providerRuntime(provider, model);
  const now = Date.now();
  const storedAttachments = attachmentsForStorage(attachments);
  const turn: Turn = {
    id: body.id,
    prompt: ephemeral ? (commitAction === "commit" ? "提交当前更改" : "提交并推送当前更改") : prompt,
    model, effort, mode, providerId, providerName: provider.name,
    startedAt: now, status: "running", parts: [],
    ...(storedAttachments.length ? { attachments: storedAttachments } : {}),
  };
  const thread: StoredThread = {
    id: threadId,
    workspaceId: workspace.id,
    agent: "claude",
    title: previous?.title ?? deriveSessionTitle(prompt, 50),
    titleSource: previous?.titleSource ?? "prompt",
    sdkSessionId: previous?.sdkSessionId,
    archived: false,
    pinned: Boolean(previous?.pinned),
    pinnedAt: previous?.pinned ? previous.pinnedAt : undefined,
    unread: ephemeral ? false : Boolean(previous?.unread),
    ephemeral,
    updatedAt: now, status: "running", turns: [...(previous?.turns ?? []), turn],
  };
  const controller = new AbortController();
  const emit = (event: StreamEvent) => {
    if (!res.destroyed && !res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
  };
  const interactions = createInteractions(emit, controller.signal, {
    initialMode: mode,
    getRules: () => readPermissionRules(dataRoot),
    rememberAllow: (name, input) => {
      const pattern = allowlistPatternForApproval(name, input);
      if (!pattern) return;
      const rules = readPermissionRules(dataRoot);
      if (rules.allowlist.includes(pattern) || evaluateToolPermission(rules, name, input) === "allow") return;
      writePermissionRules(dataRoot, { ...rules, allowlist: [...rules.allowlist, pattern] });
      console.info(`tool_permission.allowlist_synced tool=${name} patternLength=${pattern.length}`);
    },
  });
  activeRun = { turnId: turn.id, controller, interactions };
  res.once("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  const saveStartedAt = Date.now();
  try {
    store.save(thread);
    console.info(`Task saved its new turn ${taskLog} changes=1 elapsedMs=${Date.now() - saveStartedAt}`);
  } catch (error) {
    activeRun = undefined;
    console.error(`Task could not save its new turn ${taskLog} elapsedMs=${Date.now() - saveStartedAt}`, error);
    res.status(500).json({ error: "无法保存任务记录，请检查 .zerok 目录权限。" });
    return;
  }

  res.set("Content-Type", "application/x-ndjson; charset=utf-8");
  res.flushHeaders();
  emit({ type: "start", thread: publicThread(thread) });
  const heartbeat = setInterval(() => emit({ type: "ping" }), 15_000);
  console.info(`Task started its agent run ${taskLog} mode=${turn.mode} effort=${effort ?? "unspecified"} promptLength=${prompt.length} attachmentCount=${attachments.length} elapsedMs=${Date.now() - now}`);
  try {
    await runAgent({
      workspace: workspace.path,
      thread,
      turn,
      emit,
      saveSession: () => store.save(thread),
      runtime,
      sessionStore,
      abortController: controller,
      canUseTool: interactions.canUseTool,
      mcpServers: readMcpConfig(dataRoot).servers,
      skills: readSkillsConfig(dataRoot),
      attachments,
      agentPrompt,
    });
  } catch (error) {
    turn.status = "error";
    turn.error = safeError(error instanceof Error ? error.message : String(error), runtime.secret);
    if (!controller.signal.aborted) {
      console.error(`Task agent run failed ${taskLog} elapsedMs=${Date.now() - now}`, new Error("Agent execution failed."));
    }
  } finally {
    clearInterval(heartbeat);
    if (controller.signal.aborted && turn.status !== "complete") {
      turn.status = "stopped";
      delete turn.error;
    }
    turn.parts = turn.parts.map((part) => part.kind === "tool" && part.status === "running"
      ? { ...part, status: turn.status === "stopped" ? "stopped" : "unknown" }
      : part);
    thread.updatedAt = Date.now();
    turn.elapsedMs = thread.updatedAt - turn.startedAt;
    if (!ephemeral && turn.status === "complete"
      && (thread.titleSource ?? "prompt") === "prompt"
      && thread.turns.length === 1) {
      const reply = turn.parts
        .filter((part) => part.kind === "text")
        .map((part) => part.text)
        .join("\n");
      try {
        const generated = await generateSessionTitle({
          providers: providerStore,
          parts: { prompt, reply },
          preferred: { providerId, model },
          signal: AbortSignal.timeout(12_000),
        });
        thread.title = generated.title;
        thread.titleSource = "auto";
        console.info(`task_title.auto_applied ${taskLog} source=${generated.source} titleLength=${thread.title.length}`);
      } catch (error) {
        thread.title = deriveSessionTitle(prompt);
        thread.titleSource = "auto";
        console.warn(`task_title.auto_fallback ${taskLog} titleLength=${thread.title.length}`, error);
      }
    }
    const saveStartedAt = Date.now();
    try {
      thread.status = turn.status;
      store.save(thread);
      if (ephemeral && turn.status !== "running") {
        store.remove([thread.id]);
        console.info(`Task removed ephemeral commit thread ${taskLog}`);
      }
      console.info(`Task saved its result ${taskLog} status=${thread.status} changes=1 elapsedMs=${Date.now() - saveStartedAt}`);
    } catch (error) {
      console.error(`Task could not save its result ${taskLog} elapsedMs=${Date.now() - saveStartedAt}`, error);
      thread.status = turn.status = "error";
      turn.error = "无法保存本轮结果，请检查 .zerok 目录权限。";
    }
    controller.abort();
    activeRun = undefined;
    console.info(`Task finished its agent run ${taskLog} status=${turn.status} elapsedMs=${Date.now() - now}`);
    emit({ type: "finish", thread: publicThread(thread) });
    res.end();
  }
});

api.post("/turns/:turnId/stop", (req, res) => {
  if (activeRun?.turnId !== req.params.turnId) {
    res.status(409).json({ error: "这轮任务已经结束。" });
    return;
  }
  activeRun.controller.abort();
  res.sendStatus(204);
});

api.post("/turns/:turnId/permission-mode", (req, res) => {
  const mode = req.body?.mode;
  if (mode !== "review" && mode !== "auto" && mode !== "read") {
    res.status(400).json({ error: "权限级别仅支持自动写代码、需要审批或只读模式。" });
    return;
  }
  if (activeRun?.turnId !== req.params.turnId || !activeRun.interactions.setSessionMode(mode)) {
    res.status(409).json({ error: "这轮任务已经结束，无法更改权限级别。" });
    return;
  }
  res.json({ mode });
});

api.post("/turns/:turnId/interactions/:interactionId", (req, res) => {
  const decision = readDecision(req.body);
  if (!decision) {
    res.status(400).json({ error: "请选择操作或填写有效的答案。" });
    return;
  }
  if (activeRun?.turnId !== req.params.turnId
    || !activeRun.interactions.respond(req.params.interactionId, decision)) {
    res.status(409).json({ error: "此请求已结束，或答案与问题数量不符。" });
    return;
  }
  res.sendStatus(204);
});

api.use((_req, res) => res.status(404).json({ error: "找不到这个接口。" }));
const handleApiError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
  } else if (error.status === 413) {
    res.status(413).json({ error: "输入内容过长。" });
  } else if (error.status === 400) {
    res.status(400).json({ error: "JSON 请求格式有误。" });
  } else {
    console.error("接口执行失败", error);
    res.status(500).json({ error: "服务暂时无法处理这个请求。" });
  }
};
api.use(handleApiError);

if (process.argv.includes("--dev")) {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    root: appRoot,
    server: {
      middlewareMode: true,
      ws: { server },
      fs: { allow: [appRoot] },
      watch: { ignored: ["**/.zerok/**"] },
    },
  });
  app.use(vite.middlewares);
} else {
  const dist = join(appRoot, "dist");
  if (!existsSync(join(dist, "index.html"))) throw new Error("请先运行 bun run build。");
  app.use(express.static(dist));
}

server.listen(port, host, () => {
  console.log(`ZeroK is listening url=http://${host}:${port} defaultWorkspace=${defaultPath}`);
});
attachConsole(server, {
  localHosts,
  workspacePath: (id) => workspaces.get(id)?.path,
});
