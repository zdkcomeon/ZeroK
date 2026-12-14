import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getSessionInfo, importSessionToStore, query } from "@anthropic-ai/claude-agent-sdk";
import type { CanUseTool, McpServerConfig, Query, SDKUserMessage, SessionStore } from "@anthropic-ai/claude-agent-sdk";
import {
  isImageMimeType, isPdfMimeType, isTextLikeMimeType, type PromptAttachment,
} from "../shared/attachments";
import type { McpServerEntry, SkillsConfigFile } from "../shared/extensions";
import { updateParts, type PartUpdate, type ToolPart, type Turn } from "../shared/protocol";
import { promptedTools } from "../shared/permissions";
import type { ProviderRuntime } from "./providers";
import type { StoredThread } from "./store";
import { zerokIdentityPrompt } from "./zerok-identity";

const readTools = ["Read", "Glob", "Grep", "AskUserQuestion"];
const writeTools = ["Edit", "Write", "NotebookEdit", "Bash"];
const codingTools = ["TodoWrite", "WebSearch", "WebFetch"];
const privatePathTools = ["Read", "Edit", "Write", "NotebookEdit"];
const privatePaths = ["//**/.env", "//**/.env.*", "//**/.zerok/**"];
const maxToolOutput = 12_000;
const maxAgentTurns = 80;

function writesAutomatically(mode: Turn["mode"]) {
  return mode === "auto" || mode === "write";
}

function codingDirective(mode: Turn["mode"]) {
  if (mode === "read") {
    return "【本轮权限 · 只读】只能读取和搜索工作区。不要编辑文件、不要写入文件、不要执行命令。";
  }
  if (writesAutomatically(mode)) {
    return `【本轮权限 · 自动写代码】
用户要求修改、修复、实现或重构代码时，必须直接改工作区里的文件，不要只在回复里贴出应修改的代码。
用 Edit 修改已有文件，用 Write 新建文件，用 NotebookEdit 修改笔记本，用 Bash 运行检查和必要命令。
改完后用工具核对结果。不要改 .env、.zerok，也不要改工作区以外的路径。
只有用户明确说先不要改、只看或只解释时，才停留在说明。`;
  }
  return `【本轮权限 · 需要审批】
用户要求修改代码时，发起 Edit、Write 或 Bash，等用户确认后执行。不要只在回复里描述修改方案就结束。`;
}

function clipToolDetails(text: string): string {
  return text.length > maxToolOutput ? `${text.slice(0, maxToolOutput)}\n…（显示已截断）` : text;
}

const assistantErrors: Record<string, string> = {
  authentication_failed: "身份验证失败，请检查所选提供商的密钥、认证方式和 Base URL。",
  billing_error: "所选提供商的账户无法计费，请检查余额和账单设置。",
  rate_limit: "所选提供商已达到速率限制，请稍后重试。",
  invalid_request: "所选提供商拒绝了请求，请检查模型 ID 和 Anthropic Messages 兼容性。",
  server_error: "所选提供商暂时不可用，请稍后重试。",
};

export function safeError(text: string, secret?: string): string {
  return (secret ? text.replaceAll(secret, "[API 密钥]") : text).slice(0, 1_600);
}

interface RunOptions {
  workspace: string;
  thread: StoredThread;
  turn: Turn;
  runtime: ProviderRuntime;
  sessionStore: SessionStore;
  abortController: AbortController;
  canUseTool: CanUseTool;
  emit: (event: PartUpdate) => void;
  saveSession: () => void;
  mcpServers?: McpServerEntry[];
  skills?: SkillsConfigFile;
  /** 本轮请求携带的完整附件（含 base64）；优先于 turn.attachments。 */
  attachments?: PromptAttachment[];
  /** 发给模型的提示。一次性任务用它代替界面上的短提示。 */
  agentPrompt?: string;
}

function buildUserContent(prompt: string, attachments: PromptAttachment[]) {
  const text = prompt.trim() || (attachments.length ? "请查看附件。" : "");
  if (!attachments.length) return text;

  const blocks: Array<
    | { type: "text"; text: string }
    | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
    | { type: "document"; title: string; source: { type: "base64"; media_type: "application/pdf"; data: string } }
    | { type: "document"; title: string; source: { type: "text"; media_type: "text/plain"; data: string } }
  > = [];
  if (text) blocks.push({ type: "text", text });

  for (const file of attachments) {
    if (!file.data) continue;
    if (isImageMimeType(file.mimeType)) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: file.mimeType, data: file.data },
      });
      continue;
    }
    if (isPdfMimeType(file.mimeType)) {
      blocks.push({
        type: "document",
        title: file.name,
        source: { type: "base64", media_type: "application/pdf", data: file.data },
      });
      continue;
    }
    if (isTextLikeMimeType(file.mimeType, file.name)) {
      blocks.push({
        type: "document",
        title: file.name,
        source: {
          type: "text",
          media_type: "text/plain",
          data: Buffer.from(file.data, "base64").toString("utf8"),
        },
      });
    }
  }

  return blocks.length <= 1 && blocks[0]?.type === "text" ? text : blocks;
}

function toSdkMcpServers(servers: McpServerEntry[]): Record<string, McpServerConfig> {
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const server of servers.filter((item) => item.enabled)) {
    if (server.transport === "stdio") {
      mcpServers[server.name] = { type: "stdio", command: server.command, args: server.args };
    } else if (server.transport === "sse") {
      mcpServers[server.name] = { type: "sse", url: server.url };
    } else {
      mcpServers[server.name] = { type: "http", url: server.url };
    }
  }
  return mcpServers;
}

export async function runAgent(options: RunOptions) {
  const { workspace, thread, turn, runtime, sessionStore, abortController, canUseTool, emit, saveSession,
    mcpServers = [], skills = { mode: "none", skills: [] },
    attachments = turn.attachments ?? [], agentPrompt } = options;
  const sdkMcpServers = toSdkMcpServers(mcpServers);
  const hasMcp = Object.keys(sdkMcpServers).length > 0;
  const skillOption = skills.mode === "all" ? "all" as const
    : skills.mode === "none" ? undefined
      : skills.skills.filter((skill) => skill.enabled).map((skill) => skill.name);
  const previousId = thread.sdkSessionId;
  let resume: string | undefined;
  if (previousId) {
    if (await getSessionInfo(previousId, { dir: workspace, sessionStore })) {
      resume = previousId;
    } else if (await getSessionInfo(previousId, { dir: workspace })) {
      await importSessionToStore(previousId, sessionStore, { dir: workspace });
      resume = previousId;
    } else if (thread.turns.slice(0, -1).some((previous) => previous.status === "complete" || previous.parts.length > 0)) {
      throw new Error("找不到这项任务的 Claude 会话记录。请新建任务后继续。");
    } else {
      // Initialization can emit a session ID before the SDK writes a transcript.
      delete thread.sdkSessionId;
    }
  }
  abortController.signal.throwIfAborted();

  // Leave stdin open during the turn so the SDK can accept permission responses.
  let closeInput!: () => void;
  const inputClosed = new Promise<void>((resolve) => { closeInput = resolve; });
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield {
      type: "user",
      message: {
        role: "user",
        content: buildUserContent(agentPrompt ?? turn.prompt, attachments) as SDKUserMessage["message"]["content"],
      },
      parent_tool_use_id: null,
      session_id: resume ?? "",
      uuid: turn.id as SDKUserMessage["uuid"],
    };
    await inputClosed;
  }

  const update = (event: PartUpdate) => {
    turn.parts = updateParts(turn.parts, event);
    emit(event);
  };
  const putText = (id: string, text: string) => update({ type: "part", part: { kind: "text", id, text } });
  const putThinking = (id: string, text: string) => update({ type: "part", part: { kind: "thinking", id, text } });
  const tools = new Map<string, ToolPart>();
  let streamedMessage = "";
  const unfinishedTextIds: string[] = [];
  const unfinishedThinkingIds: string[] = [];
  let lastApiError: string | undefined;
  let mirrorFailed = false;
  const rememberSession = (id: string) => {
    if (id && thread.sdkSessionId !== id) {
      thread.sdkSessionId = id;
      saveSession();
    }
  };

  // The SDK writes JSONL before mirroring; keep its working copy temporary.
  const configDir = await mkdtemp(join(tmpdir(), "zerok-claude-"));
  const env: NodeJS.ProcessEnv = { ...runtime.env, CLAUDE_CONFIG_DIR: configDir };
  const effort = turn.effort === "default" ? undefined : turn.effort;
  // Claude Code gives the environment variable precedence over the SDK option.
  if (turn.effort === "default") env.CLAUDE_CODE_EFFORT_LEVEL = "auto";
  else if (effort) delete env.CLAUDE_CODE_EFFORT_LEVEL;
  let messages: Query | undefined;
  try {
    messages = query({
      prompt: input(),
      options: {
        cwd: workspace,
        resume,
        env,
        abortController,
        model: runtime.model,
        sessionStore,
        includePartialMessages: true,
        maxTurns: maxAgentTurns,
        thinking: { type: "adaptive" },
        effort,
        settingSources: skills.mode === "none" ? [] : ["user", "project"],
        strictMcpConfig: true,
        ...(hasMcp ? { mcpServers: sdkMcpServers } : {}),
        ...(skillOption ? { skills: skillOption } : {}),
        systemPrompt: { type: "preset", preset: "claude_code", append: `${zerokIdentityPrompt}\n\n${codingDirective(turn.mode)}` },
        permissionMode: "default",
        tools: turn.mode === "read"
          ? readTools
          : [...readTools, ...writeTools, ...codingTools, ...(skillOption ? ["Skill"] : [])],
        disallowedTools: [
          ...(hasMcp ? [] : ["mcp__*"]),
          ...privatePaths.flatMap((path) => privatePathTools.map((tool) => `${tool}(${path})`)),
        ],
        settings: {
          autoMemoryEnabled: false,
          permissions: {
            ask: writesAutomatically(turn.mode) ? [] : [...promptedTools],
            blockReadsOutsideWorkingDirectories: true,
            blockWritesOutsideWorkingDirectories: true,
          },
        },
        canUseTool,
      },
    });
    for await (const message of messages) {
      if (message.type === "system" && message.subtype === "init") {
        rememberSession(message.session_id);
      } else if (message.type === "system" && message.subtype === "mirror_error") {
        mirrorFailed = true;
      } else if (message.type === "stream_event") {
        const event = message.event;
        if (event.type === "message_start") {
          streamedMessage = event.message.id;
          unfinishedTextIds.length = 0;
          unfinishedThinkingIds.length = 0;
        } else if (event.type === "content_block_start" && event.content_block.type === "text") {
          const id = `stream:${streamedMessage}:${event.index}`;
          unfinishedTextIds.push(id);
          putText(id, event.content_block.text);
        } else if (event.type === "content_block_start" && event.content_block.type === "thinking") {
          const id = `think:${streamedMessage}:${event.index}`;
          unfinishedThinkingIds.push(id);
          putThinking(id, "thinking" in event.content_block ? String(event.content_block.thinking ?? "") : "");
        } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          update({ type: "delta", id: `stream:${streamedMessage}:${event.index}`, text: event.delta.text });
        } else if (event.type === "content_block_delta" && event.delta.type === "thinking_delta") {
          const chunk = "thinking" in event.delta ? String(event.delta.thinking ?? "") : "";
          if (chunk) update({ type: "delta", id: `think:${streamedMessage}:${event.index}`, text: chunk });
        }
      } else if (message.type === "assistant") {
        if (message.error) lastApiError = assistantErrors[message.error] ?? message.error;
        for (const [index, block] of message.message.content.entries()) {
          if (block.type === "text") {
            const streamedId = message.message.id === streamedMessage ? unfinishedTextIds.shift() : undefined;
            putText(streamedId ?? `message:${message.uuid}:${index}`, block.text);
          } else if (block.type === "thinking") {
            const streamedId = message.message.id === streamedMessage ? unfinishedThinkingIds.shift() : undefined;
            const text = "thinking" in block ? String(block.thinking ?? "") : "";
            if (text.trim()) putThinking(streamedId ?? `think:${message.uuid}:${index}`, text);
          } else if (block.type === "redacted_thinking") {
            putThinking(`think-redacted:${message.uuid}:${index}`, "（思考内容已按模型策略隐藏）");
          } else if (block.type === "tool_use") {
            const tool: ToolPart = {
              kind: "tool", id: block.id, name: block.name, status: "running",
              input: clipToolDetails(JSON.stringify(block.input, null, 2)),
            };
            tools.set(block.id, tool);
            update({ type: "part", part: tool });
          }
        }
      } else if (message.type === "user" && Array.isArray(message.message.content)) {
        for (const block of message.message.content) {
          if (block.type !== "tool_result") continue;
          const original = tools.get(block.tool_use_id);
          if (!original) continue;
          const output = typeof block.content === "string"
            ? block.content
            : (block.content ?? []).map((item) => item.type === "text" ? item.text : "[非文本内容]").join("\n");
          update({
            type: "part",
            part: { ...original, status: block.is_error ? "failed" : "done", output: clipToolDetails(output) },
          });
        }
      } else if (message.type === "result") {
        rememberSession(message.session_id);
        if (runtime.claudePricing) turn.costUsd = message.total_cost_usd;
        if (message.subtype === "success" && !message.is_error) {
          if (message.result && !turn.parts.some((part) => part.kind === "text" && part.text)) {
            putText(`result:${message.uuid}`, message.result);
          }
          turn.status = "complete";
        } else {
          const detail = message.subtype === "success" ? message.result : message.errors.join("\n");
          turn.status = "error";
          turn.error = message.subtype === "error_max_turns"
            ? "本轮达到执行步数上限。可以在同一任务中发消息继续。"
            : safeError(lastApiError || detail || "Agent 未能完成这项任务。", runtime.secret);
        }
        closeInput();
      }
    }
    if (turn.status === "running") throw new Error("Agent 连接提前关闭，未返回执行结果。");
    if (mirrorFailed && turn.status === "complete") {
      turn.status = "error";
      turn.error = "本轮已执行，但 SDK 会话未完整写入 SQLite，续聊时可能缺少部分上下文。";
    }
  } catch (error) {
    if (!abortController.signal.aborted && turn.status === "running") {
      turn.status = "error";
      turn.error = safeError(lastApiError ?? (error instanceof Error ? error.message : String(error)), runtime.secret);
    }
  } finally {
    closeInput();
    messages?.close();
    await rm(configDir, { recursive: true, force: true }).catch((error) => console.error("无法清理 SDK 临时目录", error));
  }
}
