import type { PromptAttachment } from "./attachments";

export type { PromptAttachment } from "./attachments";

export const modes = {
  review: "需要审批",
  auto: "自动写代码",
  read: "只读模式",
  /** 旧 Codex 任务可能仍存此值；新任务不再提供，运行时按自动写代码处理。 */
  write: "允许工作区写入",
};
export const maxPromptLength = 32_000;

/** 可选工具权限；新任务使用 review / auto / read。 */
export type Mode = keyof typeof modes;
export type TurnStatus = "running" | "complete" | "stopped" | "error";

/** Claude Agent SDK 可用的工具权限。菜单顺序：自动写代码、需要审批、只读。 */
export const availableModes = ["auto", "review", "read"] as const satisfies readonly Mode[];

/** 未记住权限时，新任务直接改工作区代码，仍受黑名单和工作区边界约束。 */
export const defaultMode = "auto" satisfies (typeof availableModes)[number];

export const thinkingEfforts = ["default", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingEffort = (typeof thinkingEfforts)[number];

export function isThinkingEffort(value: unknown): value is ThinkingEffort {
  return thinkingEfforts.some((effort) => effort === value);
}

/** 已登记的本机项目工作区。 */
export interface Workspace {
  /** `id` 是稳定的 UUID，用于选择工作区。 */
  id: string;
  /** `name` 取自目录名，用于显示。 */
  name: string;
  /** `path` 是解析符号链接后的本机绝对目录。 */
  path: string;
  /** `branch` 是当前 Git 分支。分离 HEAD 时返回 `detached HEAD`，无法读取时返回 null。 */
  branch: string | null;
  /** `changeSummary` 是相对 HEAD 的增删摘要，例如 `+12 -3`；无法读取时省略。 */
  changeSummary?: string | null;
}

/** 工作区里一次可提交的文件变更。 */
export interface GitFileChange {
  /** `path` 是相对工作区根目录的路径。 */
  path: string;
  /** `status` 表示该文件相对 HEAD 的状态。 */
  status: "added" | "modified" | "deleted" | "renamed" | "untracked";
}

/** 当前工作区可提交的 Git 变更。不是 Git 仓库时 `branch` 为 null 且 `files` 为空。 */
export interface GitStatus {
  /** `branch` 是当前分支。分离 HEAD 时为 `detached HEAD`，不是仓库时为 null。 */
  branch: string | null;
  /** `added` 是可提交变更的新增行数。 */
  added: number;
  /** `deleted` 是可提交变更的删除行数。 */
  deleted: number;
  /** `files` 是将纳入提交的文件，已排除敏感路径。 */
  files: GitFileChange[];
}

/** 提交当前工作区更改的 JSON 请求。 */
export interface GitPublishRequest {
  /** `workspaceId` 是工作区 UUID。 */
  workspaceId: string;
  /** `action` 为 `commit` 时只提交，为 `commit-and-push` 时提交后推送。 */
  action: "commit" | "commit-and-push";
  /** `providerId` 可选。提供时用该模型生成提交说明，失败则改用本地摘要。 */
  providerId?: string;
  /** `model` 可选，须是该提供商已配置的模型。 */
  model?: string;
}

/** 提交或推送完成后的 JSON 响应。 */
export interface GitPublishResult {
  /** `message` 是实际写入的提交说明。 */
  message: string;
  /** `committed` 为 true 时本地提交已创建。 */
  committed: boolean;
  /** `pushed` 为 true 时已推送到远程。 */
  pushed: boolean;
  /** `excluded` 是因敏感路径而跳过的文件。 */
  excluded: string[];
  /** `summary` 是给用户看的结果说明。 */
  summary: string;
}

/** 登记一个本机项目目录的 JSON 请求。 */
export interface RegisterWorkspaceRequest {
  /** `path` 必填，使用绝对路径或以 `~/` 开头的路径。重复登记同一目录时返回已有工作区。 */
  path: string;
}

/** 批量移除已登记工作区的 JSON 请求。 */
export interface RemoveWorkspacesRequest {
  /** `ids` 为要移除的工作区 UUID 数组，至少一个。移除后会删除对应任务记录；若全部移除，会重新登记默认工作区作为兜底。已删除的非空列表里的工作区不会在下次启动时被自动加回。 */
  ids: string[];
}

/** 批量移除工作区后的 JSON 响应。 */
export interface RemoveWorkspacesResponse {
  /** `removed` 为实际已移除的工作区 UUID。 */
  removed: string[];
  /** `workspaces` 为移除后仍登记的工作区列表。 */
  workspaces: Workspace[];
}

/** 本机目录选择器返回的目录列表。 */
export interface DirectoryListing {
  /** `path` 为当前浏览目录的绝对路径。 */
  path: string;
  /** `parent` 为上级目录的绝对路径，根目录时为 null。 */
  parent: string | null;
  /** `roots` 为可选择的文件系统根目录；Windows 包含可访问的盘符。 */
  roots: string[];
  /** `directories` 为当前目录下的文件夹，包含可解析为文件夹的符号链接。 */
  directories: DirectoryEntry[];
}

/** 目录选择器显示的文件夹。 */
export interface DirectoryEntry {
  /** `name` 为文件夹名称。 */
  name: string;
  /** `path` 为文件夹的绝对路径。 */
  path: string;
}

/** 任务标题来源：首条提示草稿、首轮自动整理、用户手动重命名。 */
export type ThreadTitleSource = "prompt" | "auto" | "user";

/** 工作区任务列表和任务详情共用的 JSON 摘要。 */
export interface ThreadSummary {
  /** `id` 是任务 UUID。 */
  id: string;
  /** `workspaceId` 是任务所属的工作区 UUID。 */
  workspaceId: string;
  /**
   * `agent` 为历史字段：旧任务可能为 claude / codex。
   * 现行运行时一律走 Claude Agent SDK，可忽略。
   */
  agent?: string;
  /** `title` 是任务的显示标题。 */
  title: string;
  /** `updatedAt` 是最近更新时间，使用 Unix 时间戳，单位为毫秒。 */
  updatedAt: number;
  /** `status` 是最近一轮的状态，可取 running、complete、stopped 或 error。 */
  status: TurnStatus;
  /** `archived` 为 true 时表示任务已归档，默认列表不返回。 */
  archived?: boolean;
  /** `pinned` 为 true 时任务置顶显示。 */
  pinned?: boolean;
  /** `pinnedAt` 是置顶时间，毫秒 Unix 时间戳；未置顶时省略。 */
  pinnedAt?: number;
  /** `unread` 为 true 时侧边栏显示未读标记。 */
  unread?: boolean;
  /**
   * `titleSource` 说明当前标题如何产生。
   * `prompt` 为首条用户输入草稿，`auto` 为首轮结束后自动整理，`user` 为手动重命名。
   */
  titleSource?: ThreadTitleSource;
  /** `ephemeral` 为 true 时是一次性后台任务，不出现在会话列表，完成后删除。 */
  ephemeral?: boolean;
}

/** 更新单个任务元数据的 JSON 请求；至少提供一个字段。 */
export interface UpdateThreadRequest {
  /**
   * `title` 可选，去除两端空白后 1–200 个字符。
   * 未同时传 `titleSource` 时写入后变为 `user`；自动重命名应显式传 `titleSource: "auto"`。
   */
  title?: string;
  /**
   * `titleSource` 可选，仅在同时提供 `title` 时生效。
   * 可取 `auto`（根据会话内容自动整理）或 `user`（手动重命名）；省略时按 `user`。
   */
  titleSource?: Extract<ThreadTitleSource, "auto" | "user">;
  /** `pinned` 可选，true 置顶，false 取消置顶。 */
  pinned?: boolean;
  /** `unread` 可选，true 标记未读，false 标记已读。 */
  unread?: boolean;
}

/** 更新任务元数据后的 JSON 响应。 */
export interface UpdateThreadResponse {
  /** `thread` 为更新后的任务摘要。 */
  thread: ThreadSummary;
}

/** 批量归档或取消归档任务的 JSON 请求。 */
export interface ArchiveThreadsRequest {
  /** `ids` 为任务 UUID 数组，至少一个。 */
  ids: string[];
  /** `archived` 为 true 时归档，为 false 时恢复到任务列表。 */
  archived: boolean;
}

/** 批量归档或取消归档后的 JSON 响应。 */
export interface ArchiveThreadsResponse {
  /** `updated` 为实际已更新的任务 UUID。 */
  updated: string[];
  /** `threads` 为更新后的任务摘要。 */
  threads: ThreadSummary[];
}

/** 批量永久删除任务的 JSON 请求。 */
export interface RemoveThreadsRequest {
  /** `ids` 为要删除的任务 UUID 数组，至少一个。 */
  ids: string[];
}

/** 批量永久删除任务后的 JSON 响应。 */
export interface RemoveThreadsResponse {
  /** `removed` 为实际已删除的任务 UUID。 */
  removed: string[];
}

/** 包含任务摘要和已有对话的 JSON 任务详情。 */
export interface Thread extends ThreadSummary {
  /** `turns` 按发送顺序返回任务内的各轮消息。 */
  turns: Turn[];
}

/** 发送新任务或继续已有任务时的 JSON 请求。 */
export interface CreateTurnRequest {
  /** `id` 必填，消息 UUID，同一任务内不可重复。 */
  id: string;
  /** `prompt` 去除两端空白后最多 32000 个字符；有附件时可为空，服务端会补默认说明。 */
  prompt: string;
  /** `attachments` 可选，本轮上传的图片 / PDF / 文本附件。 */
  attachments?: PromptAttachment[];
  /** `providerId` 是模型提供商 ID。 */
  providerId: string;
  /** `model` 是提供商支持的模型 ID。 */
  model: string;
  /** `effort` 可选，取当前模型支持的 default、low、medium、high、xhigh 或 max。default 采用模型默认档位，省略时沿用运行时的原有设置。 */
  effort?: ThinkingEffort;
  /** `mode` 必填，可取 review、auto 或 read。 */
  mode: Mode;
  /** `ephemeral` 为 true 时任务不进入会话列表，完成后删除。 */
  ephemeral?: boolean;
  /** `commitAction` 仅用于一次性提交任务。 */
  commitAction?: "commit" | "commit-and-push";
}

/** 任务记录中一轮用户请求及对应的 Agent 执行结果。 */
export interface Turn {
  /** `id` 是这轮消息的 UUID。 */
  id: string;
  /** `prompt` 是用户提交的任务内容。 */
  prompt: string;
  /** `attachments` 是本轮附件元数据（历史通常不含完整 base64）。 */
  attachments?: PromptAttachment[];
  /** `model` 是所用模型的 ID。 */
  model: string;
  /** `effort` 是这一轮请求的思考档位，取值与请求一致。未指定档位的记录省略此字段。 */
  effort?: ThinkingEffort;
  /** `providerId` 是提供商 ID，旧任务可能省略。 */
  providerId?: string;
  /** `providerName` 是该轮发送时的提供商名称，未记录时省略。 */
  providerName?: string;
  /** `mode` 是该轮工具权限，可取 review、auto 或 read，旧任务可能为 write。 */
  mode: Mode;
  /** `startedAt` 是开始时间，使用毫秒 Unix 时间戳。 */
  startedAt: number;
  /** `elapsedMs` 是该轮耗时，单位毫秒，结束后返回。 */
  elapsedMs?: number;
  /** `costUsd` 是该轮费用，单位美元，提供商给出费用时返回。 */
  costUsd?: number;
  /** `status` 可取 running、complete、stopped 或 error。 */
  status: TurnStatus;
  /** `error` 是该轮报错或中断信息，存在时返回。 */
  error?: string;
  /** `parts` 按输出顺序保存文本和工具调用。 */
  parts: Part[];
}

export interface TextPart {
  kind: "text";
  id: string;
  text: string;
}

/** 模型扩展思考 / reasoning 摘要，回答页可折叠展示。 */
export interface ThinkingPart {
  kind: "thinking";
  id: string;
  text: string;
  /** 该段思考耗时，毫秒；未知时省略。 */
  elapsedMs?: number;
}

export interface ToolPart {
  kind: "tool";
  id: string;
  name: string;
  input: string;
  status: "running" | "done" | "failed" | "stopped" | "unknown";
  output?: string;
}

export type Part = TextPart | ThinkingPart | ToolPart;

export interface Question {
  question: string;
  header: string;
  options: { label: string; description: string }[];
  multiSelect: boolean;
}

export type Interaction =
  | { kind: "approval"; id: string; name: string; input: string; reason?: string }
  | { kind: "question"; id: string; questions: Question[] };

export type Decision =
  | { action: "allow" | "deny" | "allow-session" }
  | { action: "answer"; answers: string[] };

export type PartUpdate =
  | { type: "part"; part: Part }
  | { type: "delta"; id: string; text: string };

export type StreamEvent =
  | { type: "start" | "finish"; thread: Thread }
  | { type: "interaction"; interaction: Interaction }
  | { type: "interaction-end"; id: string }
  | { type: "permission-mode"; mode: Extract<Mode, "review" | "auto" | "read"> }
  | { type: "ping" }
  | PartUpdate;

export function updateParts(parts: Part[], update: PartUpdate): Part[] {
  if (update.type === "delta") {
    return parts.map((part) => (part.kind === "text" || part.kind === "thinking") && part.id === update.id
      ? { ...part, text: part.text + update.text }
      : part);
  }

  if (!parts.some((part) => part.id === update.part.id)) return [...parts, update.part];
  return parts.map((part) => part.id === update.part.id ? update.part : part);
}

export function summarize(thread: Thread): ThreadSummary {
  const { id, workspaceId, title, updatedAt, status, agent, archived, pinned, pinnedAt, unread, titleSource } = thread;
  return {
    id,
    workspaceId,
    title,
    updatedAt,
    status,
    agent,
    archived: Boolean(archived),
    pinned: Boolean(pinned),
    pinnedAt: pinned && pinnedAt ? pinnedAt : undefined,
    unread: Boolean(unread),
    titleSource: titleSource ?? "prompt",
    ephemeral: Boolean(thread.ephemeral),
  };
}

/** 从文本截出短标题；自动命名优先走服务端主题生成，这里作草稿与回退。 */
export function deriveSessionTitle(prompt: string, maxChars = 18): string {
  const firstLine = prompt.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? prompt;
  const cleaned = firstLine
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/[#>*_\-\[\]()（）]+/g, " ")
    .replace(/^(请|麻烦|帮我|我想要?|能否|可以|帮忙)+/u, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "新任务";
  if (/^(你是谁|你是什么|自我介绍|介绍一下你自己|你叫什么)/u.test(cleaned)
    || /你是.*(模型|谁|什么|助手)/u.test(cleaned)
    || /自我介绍一下/u.test(cleaned)) {
    return "自我介绍";
  }
  if (/(浏览|了解|介绍|讲讲|看看).{0,16}(项目|仓库|代码库|代码结构|目录结构)/u.test(cleaned)) {
    return "了解项目";
  }
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, maxChars).join("")}…`;
}

/** 置顶任务排前，其余按最近更新时间倒序。 */
export function compareThreadSummaries(a: ThreadSummary, b: ThreadSummary): number {
  const pinnedA = a.pinned ? 1 : 0;
  const pinnedB = b.pinned ? 1 : 0;
  if (pinnedA !== pinnedB) return pinnedB - pinnedA;
  if (pinnedA && pinnedB) return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
  return b.updatedAt - a.updatedAt;
}
