/** 会话上下文用量分段，供回答页 Context Usage 面板展示。 */

export type ContextUsageKind =
  | "system"
  | "tools"
  | "rules"
  | "skills"
  | "mcp"
  | "conversation";

export interface ContextUsageSegment {
  /** 分段种类，对应面板色块。 */
  kind: ContextUsageKind;
  /** 面向用户的分段名称。 */
  label: string;
  /** 估算 token 数。 */
  tokens: number;
}

export interface ContextUsageReport {
  /** 当前估算已用 token。 */
  usedTokens: number;
  /** 假定上下文窗口上限。 */
  windowTokens: number;
  /** 已用百分比，0–100。 */
  percent: number;
  /** 各分段明细，按用量从大到小之外保持稳定展示顺序。 */
  segments: ContextUsageSegment[];
  /** true 表示基于字符启发式估算，非模型官方 tokenizer。 */
  estimated: true;
  /** 参与统计的任务 ID；新建任务尚未落库时省略。 */
  threadId?: string;
  /** 工作区 ID。 */
  workspaceId: string;
}

export const contextUsageLabels: Record<ContextUsageKind, string> = {
  system: "系统提示",
  tools: "工具定义",
  rules: "规则",
  skills: "Skills",
  mcp: "MCP 与动态工具",
  conversation: "会话内容",
};

export const contextUsageColors: Record<ContextUsageKind, string> = {
  system: "#8b8b8b",
  tools: "#a78bfa",
  rules: "#4ade80",
  skills: "#fbbf24",
  mcp: "#f472b6",
  conversation: "#fb923c",
};

/** 格式化 token：517 / 4.3K / 74.4K */
export function formatTokenCount(tokens: number): string {
  const value = Math.max(0, Math.round(tokens));
  if (value < 1_000) return String(value);
  if (value < 10_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
