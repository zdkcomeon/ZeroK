import { randomUUID } from "node:crypto";
import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type { Decision, Interaction, Question, StreamEvent } from "../shared/protocol";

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
  if (body.action === "allow" || body.action === "deny") return { action: body.action };
  if (body.action === "answer" && "answers" in body && Array.isArray(body.answers)
    && body.answers.length <= 4
    && body.answers.every((answer) => typeof answer === "string" && answer.trim() && answer.length <= 4_000)) {
    return { action: "answer", answers: body.answers };
  }
}

export function createInteractions(emit: (event: StreamEvent) => void, runSignal: AbortSignal) {
  const pending = new Map<string, (decision: Decision) => boolean>();
  const canUseTool: CanUseTool = async (name, input, options) => {
    const signal = AbortSignal.any([runSignal, options.signal]);
    if (signal.aborted) return { behavior: "deny", message: "任务已停止。" };

    const id = randomUUID();
    let interaction: Interaction;
    // MCP tools are already gated by ZeroK's enabled mcp.json list at agent start.
    if (name.startsWith("mcp__")) {
      return { behavior: "allow", updatedInput: input };
    }
    if (name === "AskUserQuestion") {
      if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 4
        || !input.questions.every(isQuestion)) {
        return { behavior: "deny", message: "问题格式无效，请重新组织问题。" };
      }
      interaction = { kind: "question", id, questions: input.questions };
    } else if (name === "Bash" || name === "Edit" || name === "Write") {
      interaction = {
        kind: "approval",
        id,
        name,
        input: JSON.stringify(input, null, 2),
        reason: options.decisionReason,
      };
    } else {
      return { behavior: "deny", message: "此工具请求超出当前工作区权限。" };
    }

    return new Promise<PermissionResult>((resolve) => {
      const finish = (result: PermissionResult) => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        pending.delete(id);
        emit({ type: "interaction-end", id });
        resolve(result);
      };
      const abort = () => finish({ behavior: "deny", message: "任务已停止。" });
      const timeout = setTimeout(() => finish({ behavior: "deny", message: "等待用户响应超时。" }), 300_000);

      pending.set(id, (decision) => {
        if (decision.action === "deny") {
          finish({ behavior: "deny", message: "用户拒绝了这次请求。" });
        } else if (interaction.kind === "approval" && decision.action === "allow") {
          finish({ behavior: "allow", updatedInput: input });
        } else if (interaction.kind === "question" && decision.action === "answer"
          && decision.answers.length === interaction.questions.length) {
          const answers = Object.fromEntries(interaction.questions.map(({ question }, i) => [question, decision.answers[i]]));
          finish({ behavior: "allow", updatedInput: { ...input, answers } });
        } else {
          return false;
        }
        return true;
      });
      signal.addEventListener("abort", abort, { once: true });
      emit({ type: "interaction", interaction });
    });
  };

  return {
    canUseTool,
    respond: (id: string, decision: Decision) => pending.get(id)?.(decision) ?? false,
  };
}
