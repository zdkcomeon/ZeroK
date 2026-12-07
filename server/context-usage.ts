import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  contextUsageLabels,
  type ContextUsageKind,
  type ContextUsageReport,
  type ContextUsageSegment,
} from "../shared/context-usage";
import type { SkillsConfigFile } from "../shared/extensions";
import type { Thread } from "../shared/protocol";
import { readMcpConfig, readSkillsConfig } from "./user-config";
import { zerokIdentityPrompt } from "./zerok-identity";

/** 内置 Agent 工具 schema 的粗估（无官方 tokenizer 时的占位）。 */
const builtinToolTokens = 4_200;

/** 每个已启用 MCP 服务器的工具描述粗估。 */
const mcpServerToolTokens = 1_600;

function estimateTokens(text: string): number {
  if (!text) return 0;
  let ascii = 0;
  let other = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 128) ascii += 1;
    else other += 1;
  }
  return Math.max(0, Math.round(ascii / 4 + other / 1.8));
}

function readText(path: string, max = 400_000): string {
  try {
    if (!existsSync(path)) return "";
    return readFileSync(path, "utf8").slice(0, max);
  } catch {
    return "";
  }
}

function collectRuleFiles(workspacePath: string): string {
  const names = ["AGENTS.md", "CLAUDE.md", "AGENT.md", ".cursorrules"];
  const chunks: string[] = [];
  for (const name of names) {
    const text = readText(join(workspacePath, name));
    if (text.trim()) chunks.push(text);
  }
  const rulesDir = join(workspacePath, ".cursor", "rules");
  if (existsSync(rulesDir)) {
    try {
      for (const entry of readdirSync(rulesDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!/\.(md|mdc|txt)$/i.test(entry.name)) continue;
        const text = readText(join(rulesDir, entry.name));
        if (text.trim()) chunks.push(text);
      }
    } catch (error) {
      console.warn(`context_usage.rules_dir_failed path=${rulesDir}`, error);
    }
  }
  return chunks.join("\n\n");
}

function skillBody(skills: SkillsConfigFile): string {
  if (skills.mode === "none") return "";
  const selected = skills.mode === "all"
    ? skills.skills
    : skills.skills.filter((skill) => skill.enabled);
  const chunks: string[] = [];
  for (const skill of selected) {
    chunks.push(`${skill.name}\n${skill.description}`);
    const skillMd = skill.path
      ? readText(join(skill.path, "SKILL.md")) || readText(skill.path)
      : "";
    if (skillMd.trim()) chunks.push(skillMd);
  }
  return chunks.join("\n\n");
}

function mcpBody(dataRoot: string): { text: string; serverCount: number } {
  const enabled = readMcpConfig(dataRoot).servers.filter((server) => server.enabled);
  if (!enabled.length) return { text: "", serverCount: 0 };
  const text = enabled.map((server) => JSON.stringify({
    name: server.name,
    transport: server.transport,
    command: server.command,
    args: server.args,
    url: server.url,
  })).join("\n");
  return { text, serverCount: enabled.length };
}

function conversationBody(thread: Thread | undefined, draft: string): string {
  const chunks: string[] = [];
  if (thread) {
    for (const turn of thread.turns) {
      chunks.push(turn.prompt);
      for (const part of turn.parts) {
        if (part.kind === "text" || part.kind === "thinking") chunks.push(part.text);
        else chunks.push(`${part.name}\n${part.input}\n${part.output ?? ""}`);
      }
    }
  }
  if (draft.trim()) chunks.push(draft);
  return chunks.join("\n\n");
}

function segment(kind: ContextUsageKind, tokens: number): ContextUsageSegment {
  return { kind, label: contextUsageLabels[kind], tokens: Math.max(0, Math.round(tokens)) };
}

export function buildContextUsage(options: {
  dataRoot: string;
  workspaceId: string;
  workspacePath: string;
  thread?: Thread;
  draft?: string;
  model?: string;
  windowTokens: number | null;
}): ContextUsageReport {
  const startedAt = Date.now();
  const skills = readSkillsConfig(options.dataRoot);
  const mcp = mcpBody(options.dataRoot);
  const systemTokens = estimateTokens(zerokIdentityPrompt);
  const toolTokens = builtinToolTokens;
  const rulesTokens = estimateTokens(collectRuleFiles(options.workspacePath));
  const skillsTokens = estimateTokens(skillBody(skills));
  const mcpTokens = estimateTokens(mcp.text) + mcp.serverCount * mcpServerToolTokens;
  const conversationTokens = estimateTokens(conversationBody(options.thread, options.draft ?? ""));

  const segments = [
    segment("system", systemTokens),
    segment("tools", toolTokens),
    segment("rules", rulesTokens),
    segment("skills", skillsTokens),
    segment("mcp", mcpTokens),
    segment("conversation", conversationTokens),
  ].filter((item) => item.tokens > 0 || item.kind === "system" || item.kind === "tools" || item.kind === "conversation");

  const usedTokens = segments.reduce((sum, item) => sum + item.tokens, 0);
  const windowTokens = options.windowTokens;
  const percent = windowTokens === null ? null : Math.min(100, Math.round((usedTokens / windowTokens) * 100));

  console.info(
    `Context usage estimated workspaceId=${options.workspaceId} threadId=${options.thread?.id ?? "-"} `
    + `usedTokens=${usedTokens} windowTokens=${windowTokens} percent=${percent} elapsedMs=${Date.now() - startedAt}`,
  );

  return {
    usedTokens,
    windowTokens,
    percent,
    model: options.model,
    segments,
    estimated: true,
    threadId: options.thread?.id,
    workspaceId: options.workspaceId,
  };
}
