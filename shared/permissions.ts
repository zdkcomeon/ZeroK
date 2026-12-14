/** 工具审批规则：白名单跳过审批，黑名单直接拒绝。 */
export interface PermissionRules {
  /** 白名单模式，每行一条；匹配成功则无需审批。 */
  allowlist: string[];
  /** 黑名单模式，每行一条；匹配成功则直接拒绝。 */
  denylist: string[];
}

export const defaultPermissionRules: PermissionRules = {
  allowlist: [],
  denylist: [],
};

const maxPatterns = 200;
const maxPatternLength = 4_000;

function normalizePatternList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const patterns: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const pattern = item.trim();
    if (!pattern || pattern.length > maxPatternLength || seen.has(pattern)) continue;
    seen.add(pattern);
    patterns.push(pattern);
    if (patterns.length >= maxPatterns) break;
  }
  return patterns;
}

export function normalizePermissionRules(value: unknown): PermissionRules {
  if (!value || typeof value !== "object") return { ...defaultPermissionRules, allowlist: [], denylist: [] };
  const row = value as Record<string, unknown>;
  return {
    allowlist: normalizePatternList(row.allowlist),
    denylist: normalizePatternList(row.denylist),
  };
}

/** 简单通配：`*` 匹配任意长度；大小写不敏感。 */
export function matchPermissionPattern(pattern: string, text: string): boolean {
  const needle = pattern.trim();
  const haystack = text.trim();
  if (!needle || !haystack) return false;
  if (needle === "*") return true;
  const escaped = needle.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "iu").test(haystack);
}

function bashCommand(input: Record<string, unknown>): string {
  return typeof input.command === "string" ? input.command : "";
}

const fileMutationTools = new Set(["Edit", "Write", "NotebookEdit"]);

/** 会改文件、执行命令或向外发送内容的工具。审批模式逐次确认，自动写代码模式直接放行。 */
export const promptedTools = ["Edit", "Write", "NotebookEdit", "Bash", "WebFetch"] as const;

function pathTarget(input: Record<string, unknown>): string {
  for (const key of ["file_path", "notebook_path", "path"]) {
    if (typeof input[key] === "string" && input[key]) return input[key];
  }
  return "";
}

function subjectsForTool(name: string, input: Record<string, unknown>): string[] {
  const subjects = [name];
  if (name === "Bash") {
    const command = bashCommand(input);
    if (command) subjects.push(command);
  } else if (fileMutationTools.has(name)) {
    const path = pathTarget(input);
    if (path) subjects.push(path, `${name} ${path}`);
  }
  return subjects;
}

export type PermissionVerdict = "allow" | "deny" | "ask";

/** 先黑名单后白名单；都未命中则交给会话审批级别。 */
export function evaluateToolPermission(
  rules: PermissionRules,
  name: string,
  input: Record<string, unknown>,
): PermissionVerdict {
  const subjects = subjectsForTool(name, input);
  for (const pattern of rules.denylist) {
    if (subjects.some((subject) => matchPermissionPattern(pattern, subject))) return "deny";
  }
  for (const pattern of rules.allowlist) {
    if (subjects.some((subject) => matchPermissionPattern(pattern, subject))) return "allow";
  }
  return "ask";
}

const shellMeta = /[;&|`<>\n\r]|\$\(/;

/** 用户点「此后自动允许」时写入白名单的模式。简单命令用前缀，复杂脚本用原文。 */
export function allowlistPatternForApproval(name: string, input: Record<string, unknown>): string | undefined {
  if (name === "Bash") {
    const command = bashCommand(input).trim();
    if (!command || command.length > maxPatternLength) return undefined;
    const token = command.match(/^([A-Za-z0-9_./+-]+)(?:\s|$)/)?.[1];
    if (token && !shellMeta.test(command)) return `${token} *`;
    return command;
  }
  if (fileMutationTools.has(name)) {
    const path = pathTarget(input).trim();
    if (!path || path.length > maxPatternLength) return undefined;
    return path;
  }
  return undefined;
}
