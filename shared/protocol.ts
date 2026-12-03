export const agents = {
  claude: "Claude Agent",
  codex: "Codex",
};

export const modes = {
  review: "需要审批",
  read: "只读模式",
  write: "允许工作区写入",
};
export const maxPromptLength = 32_000;

export type Agent = keyof typeof agents;
export type Mode = keyof typeof modes;
export type TurnStatus = "running" | "complete" | "stopped" | "error";

export const agentModes: Record<Agent, readonly Mode[]> = {
  claude: ["review", "read"],
  codex: ["read", "write"],
};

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

/** 工作区任务列表和任务详情共用的 JSON 摘要。 */
export interface ThreadSummary {
  /** `id` 是任务 UUID。 */
  id: string;
  /** `workspaceId` 是任务所属的工作区 UUID。 */
  workspaceId: string;
  /** `agent` 是任务使用的执行框架。旧任务缺省时使用 claude。 */
  agent?: Agent;
  /** `title` 是任务的显示标题。 */
  title: string;
  /** `updatedAt` 是最近更新时间，使用 Unix 时间戳，单位为毫秒。 */
  updatedAt: number;
  /** `status` 是最近一轮的状态，可取 running、complete、stopped 或 error。 */
  status: TurnStatus;
  /** `archived` 为 true 时表示任务已归档，默认列表不返回。 */
  archived?: boolean;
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
  /** `prompt` 必填，去除两端空白后最多 32000 个字符。 */
  prompt: string;
  /** `agent` 可选，claude 或 codex，缺省时使用 claude；续聊应沿用任务的框架。 */
  agent?: Agent;
  /** `providerId` 仅用于 Claude，缺省时使用内置 Anthropic 提供商。 */
  providerId?: string;
  /** `model` 是 Claude 提供商支持的模型 ID，Claude 任务必填；Codex 使用本地模型配置。 */
  model?: string;
  /** `mode` 必填，Claude 支持 review 和 read，Codex 支持 read 和 write。 */
  mode: Mode;
}

/** 任务记录中一轮用户请求及对应的 Agent 执行结果。 */
export interface Turn {
  /** `id` 是这轮消息的 UUID。 */
  id: string;
  /** `prompt` 是用户提交的任务内容。 */
  prompt: string;
  /** `model` 是所用模型的 ID，Codex 使用本地配置且模型未知时可为空。 */
  model: string;
  /** `providerId` 是 Claude 提供商 ID，旧任务和 Codex 任务可能省略。 */
  providerId?: string;
  /** `providerName` 是该轮发送时的提供商名称，未记录时省略。 */
  providerName?: string;
  /** `mode` 是该轮工具权限，可取 review、read 或 write。 */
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
  | { action: "allow" | "deny" }
  | { action: "answer"; answers: string[] };

export type PartUpdate =
  | { type: "part"; part: Part }
  | { type: "delta"; id: string; text: string };

export type StreamEvent =
  | { type: "start" | "finish"; thread: Thread }
  | { type: "interaction"; interaction: Interaction }
  | { type: "interaction-end"; id: string }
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

export function summarize({ id, workspaceId, title, updatedAt, status, agent, archived }: Thread): ThreadSummary {
  return { id, workspaceId, title, updatedAt, status, agent, archived: Boolean(archived) };
}
