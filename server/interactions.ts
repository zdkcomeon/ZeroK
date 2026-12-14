import { randomUUID } from "node:crypto";
import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { evaluateToolPermission, promptedTools, type PermissionRules } from "../shared/permissions";
import type { Decision, Interaction, Mode, Question, StreamEvent } from "../shared/protocol";

function isQuestion(value: unknown): value is Question {
  return value !== null && typeof value === "object"
    && "question" in value && typeof value.question === "string" && Boolean(value.question.trim())
    && "header" in value && typeof value.header === "string"
    && "multiSelect" in value && typeof value.multiSelect === "boolean"
    && "options" in value && Array.isArray(value.options) && value.options.length > 0
    && value.options.every((option: unknown) => option !== null && typeof option === "object"
      && "label" in option && typeof option.label === "string"
      && "description" in option && typeof option.description === "string");
}

export function readDecision(body: unknown): Decision | undefined {
  if (!body || typeof body !== "object" || !("action" in body)) return;
  if (body.action === "allow" || body.action === "deny" || body.action === "allow-session") {
    return { action: body.action };
  }
  if (body.action === "answer" && "answers" in body && Array.isArray(body.answers)
    && body.answers.length <= 4
    && body.answers.every((answer) => typeof answer === "string" && answer.trim() && answer.length <= 4_000)) {
    return { action: "answer", answers: body.answers };
  }
}

function asRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? input as Record<string, unknown> : {};
}

export function createInteractions(
  emit: (event: StreamEvent) => void,
  runSignal: AbortSignal,
  options: {
    initialMode: Mode;
    getRules: () => PermissionRules;
    rememberAllow?: (name: string, input: Record<string, unknown>) => void;
  },
) {
  const pending = new Map<string, (decision: Decision) => boolean>();
  let sessionMode: Mode = options.initialMode === "write" ? "auto" : options.initialMode;

  const canUseTool: CanUseTool = async (name, input, toolOptions) => {
    const signal = AbortSignal.any([runSignal, toolOptions.signal]);
    if (signal.aborted) return { behavior: "deny", message: "任务已停止。" };

    // MCP tools are already gated by ZeroK's enabled mcp.json list at agent start.
    if (name.startsWith("mcp__")) {
      return { behavior: "allow", updatedInput: input };
    }
    if (name === "AskUserQuestion") {
      if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 4
        || !input.questions.every(isQuestion)) {
        return { behavior: "deny", message: "问题格式无效，请重新组织问题。" };
      }
      const interaction: Interaction = { kind: "question", id: randomUUID(), questions: input.questions };
      return waitForDecision(interaction, input, signal, (decision) => {
        if (decision.action !== "answer" || decision.answers.length !== interaction.questions.length) return false;
        const answers = Object.fromEntries(interaction.questions.map(({ question }, i) => [question, decision.answers[i]]));
        return { behavior: "allow", updatedInput: { ...input, answers } };
      });
    }

    const openTools = new Set<string>(["Read", "Glob", "Grep", "TodoWrite", "WebSearch", "Skill"]);
    if (openTools.has(name)) {
      return { behavior: "allow", updatedInput: input };
    }
    if (!(promptedTools as readonly string[]).includes(name)) {
      return { behavior: "deny", message: "此工具请求超出当前工作区权限。" };
    }

    const rules = options.getRules();
    const verdict = evaluateToolPermission(rules, name, asRecord(input));
    if (verdict === "deny") {
      console.info(`tool_permission.denied tool=${name} reason=denylist`);
      return { behavior: "deny", message: "该操作命中权限黑名单，已拒绝。" };
    }
    if (sessionMode === "read") {
      console.info(`tool_permission.denied tool=${name} reason=session_read`);
      return { behavior: "deny", message: "当前为只读模式，不能执行写入或命令。" };
    }
    if (verdict === "allow") {
      console.info(`tool_permission.allowed tool=${name} reason=allowlist`);
      return { behavior: "allow", updatedInput: input };
    }
    if (sessionMode === "auto") {
      console.info(`tool_permission.allowed tool=${name} reason=session_auto`);
      return { behavior: "allow", updatedInput: input };
    }

    const interaction: Interaction = {
      kind: "approval",
      id: randomUUID(),
      name,
      input: JSON.stringify(input, null, 2),
      reason: toolOptions.decisionReason,
    };
    return waitForDecision(interaction, input, signal, (decision) => {
      if (decision.action === "deny") {
        return { behavior: "deny", message: "用户拒绝了这次请求。" };
      }
      if (decision.action === "allow" || decision.action === "allow-session") {
        if (decision.action === "allow-session") {
          sessionMode = "auto";
          emit({ type: "permission-mode", mode: "auto" });
          try {
            options.rememberAllow?.(name, asRecord(input));
          } catch (error) {
            console.error(`tool_permission.allowlist_sync_failed tool=${name}`, error);
          }
          console.info(`tool_permission.session_auto_enabled tool=${name}`);
        }
        return { behavior: "allow", updatedInput: input };
      }
      return false;
    });
  };

  function waitForDecision(
    interaction: Interaction,
    input: unknown,
    signal: AbortSignal,
    resolveDecision: (decision: Decision) => PermissionResult | false,
  ): Promise<PermissionResult> {
    return new Promise<PermissionResult>((resolve) => {
      const finish = (result: PermissionResult) => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        pending.delete(interaction.id);
        emit({ type: "interaction-end", id: interaction.id });
        resolve(result);
      };
      const abort = () => finish({ behavior: "deny", message: "任务已停止。" });
      const timeout = setTimeout(() => finish({ behavior: "deny", message: "等待用户响应超时。" }), 300_000);

      pending.set(interaction.id, (decision) => {
        const result = resolveDecision(decision);
        if (!result) return false;
        finish(result);
        return true;
      });
      signal.addEventListener("abort", abort, { once: true });
      emit({ type: "interaction", interaction });
      void input;
    });
  }

  return {
    canUseTool,
    respond: (id: string, decision: Decision) => pending.get(id)?.(decision) ?? false,
    sessionMode: () => sessionMode,
    setSessionMode(mode: Mode) {
      const next = mode === "write" ? "auto" : mode;
      if (next !== "review" && next !== "auto" && next !== "read") return false;
      sessionMode = next;
      emit({ type: "permission-mode", mode: next });
      console.info(`tool_permission.session_mode_set mode=${next}`);
      return true;
    },
  };
}
