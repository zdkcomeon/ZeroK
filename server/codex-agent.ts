import { Codex, type ThreadItem } from "@openai/codex-sdk";
import { updateParts, type PartUpdate, type ToolPart, type Turn } from "../shared/protocol";
import type { StoredThread } from "./store";

const codexEnvironment = [
  "HOME", "USERPROFILE", "PATH", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR", "LANG",
  "CODEX_HOME", "CODEX_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL",
];

interface CodexRunOptions {
  workspace: string;
  thread: StoredThread;
  turn: Turn;
  signal: AbortSignal;
  emit: (event: PartUpdate) => void;
  saveSession: () => void;
}

function codexFailure(message: string) {
  if (/\b401\b|\b403\b|unauthorized|authentication|api key.*(?:missing|required)|not logged in/i.test(message)) {
    return "Codex 身份验证失败。请检查本机 Codex 登录状态或 OpenAI API 密钥。";
  }
  if (/\b429\b|rate limit|usage limit/i.test(message)) return "Codex 已达到用量或速率限制，请稍后重试。";
  if (/session.*(?:not found|no longer exists)|no rollout found/i.test(message)) {
    return "找不到这项任务的 Codex 会话。请确认 Codex 会话目录未变更。";
  }
  return "Codex 执行失败。请检查本机 Codex 登录状态、模型配置和网络连接。";
}

function toPart(item: ThreadItem, redact: (value: string) => string): PartUpdate | undefined {
  if (item.type === "agent_message") return { type: "part", part: { kind: "text", id: item.id, text: redact(item.text) } };

  if (item.type !== "command_execution" && item.type !== "file_change") return;
  const status: ToolPart["status"] = item.status === "completed" ? "done" : item.status === "failed" ? "failed" : "running";
  const itemText = item.type === "command_execution" ? item.command : JSON.stringify(item.changes, null, 2);
  const output = item.type === "command_execution" ? item.aggregated_output : undefined;
  const clip = (value: string) => redact(value).slice(0, 12_000);
  return { type: "part", part: {
    kind: "tool", id: item.id, name: item.type === "command_execution" ? "Bash" : "Edit",
    input: clip(itemText), status, output: output ? clip(output) : undefined,
  } };
}

export async function runCodexAgent({ workspace, thread, turn, signal, emit, saveSession }: CodexRunOptions) {
  signal.throwIfAborted();
  const startedAt = Date.now();
  const context = `workspaceId=${thread.workspaceId} threadId=${thread.id} turnId=${turn.id}`;
  const previousId = thread.sdkSessionId;
  const env: Record<string, string> = {};
  for (const name of codexEnvironment) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  const redact = (value: string) => [env.CODEX_API_KEY, env.OPENAI_API_KEY].reduce(
    (text, secret) => secret ? text.replaceAll(secret, "[API 密钥]") : text, value,
  );
  const access = turn.mode === "write" ? "write" : "read";
  const codex = new Codex({
    codexPathOverride: process.env.ZEROK_CODEX_PATH?.trim() || undefined,
    env,
    config: {
      default_permissions: "zerok_task",
      shell_environment_policy: { inherit: "core", ignore_default_excludes: false },
      features: { hooks: false, apps: false, plugins: false },
      mcp_servers: {},
    },
    configOverrides: [
      'permissions.zerok_task.network.enabled=false',
      `permissions.zerok_task.filesystem={":minimal"="read", glob_scan_max_depth=5, ":workspace_roots"={"."="${access}", ".git"="read", ".env"="deny", "**/.env"="deny", "**/.env.*"="deny", ".zerok"="deny"}}`,
    ],
  });
  const options = { workingDirectory: workspace, skipGitRepoCheck: true, approvalPolicy: "never", webSearchMode: "disabled" } as const;
  const sdkThread = previousId ? codex.resumeThread(previousId, options) : codex.startThread(options);
  console.info(`Codex SDK run started ${context} mode=${turn.mode} resume=${Boolean(previousId)} promptLength=${turn.prompt.length}`);
  let failure: string | undefined;
  let completed = false;
  let eventsRead = 0;

  try {
    const { events } = await sdkThread.runStreamed(turn.prompt, { signal });
    for await (const event of events) {
      eventsRead++;
      if (event.type === "thread.started") {
        if (previousId && previousId !== event.thread_id) {
          failure = "Codex 返回了不同的会话。请在同一个任务中重试。";
          break;
        }
        if (!previousId) {
          thread.sdkSessionId = event.thread_id;
          saveSession();
        }
        console.info(`Codex SDK resolved its session ${context} resumed=${Boolean(previousId)} elapsedMs=${Date.now() - startedAt}`);
      } else if (event.type === "item.started" || event.type === "item.updated" || event.type === "item.completed") {
        const part = toPart(event.item, redact);
        if (part) {
          turn.parts = updateParts(turn.parts, part);
          emit(part);
        }
      } else if (event.type === "turn.completed") {
        completed = true;
        console.info(`Codex SDK reported usage ${context} inputTokens=${event.usage.input_tokens} outputTokens=${event.usage.output_tokens}`);
      } else if (event.type === "turn.failed" || event.type === "error") {
        failure = codexFailure(event.type === "turn.failed" ? event.error.message : event.message);
      }
    }
  } catch (error) {
    if (signal.aborted) return;
    failure ??= codexFailure(error instanceof Error ? error.message : String(error));
    console.error(`Codex SDK stream failed ${context} events=${eventsRead} elapsedMs=${Date.now() - startedAt}`, new Error(failure));
  }

  if (signal.aborted) return;
  if (failure || !completed) {
    turn.status = "error";
    turn.error = failure ?? "Codex 连接提前关闭，未返回执行结果。";
  } else {
    turn.status = "complete";
  }
  console.info(`Codex SDK run finished ${context} status=${turn.status} events=${eventsRead} elapsedMs=${Date.now() - startedAt}`);
}
