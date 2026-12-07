import type { McpServerEntry, SkillEntry, SkillsConfigFile } from "../shared/extensions";
import { availableModes, modes, type Mode } from "../shared/protocol";

export type CommandTrigger = "/" | "@";

export interface CommandItem {
  id: string;
  trigger: CommandTrigger;
  label: string;
  description: string;
  /** 替换触发词后写入输入框的文本；动作为空字符串。 */
  insert: string;
  kind: "prompt" | "mention" | "action";
  action?: "mode";
  mode?: Mode;
}

export interface TriggerMatch {
  trigger: CommandTrigger;
  /** 触发符在全文中的起始下标。 */
  start: number;
  query: string;
}

const taskTemplates: Array<{ label: string; description: string; prompt: string }> = [
  {
    label: "了解项目",
    description: "浏览项目用途、技术栈与目录结构，并说明如何本地运行。",
    prompt: "请浏览这个项目，介绍它的主要用途、技术栈和目录结构。说明从哪里开始阅读，以及如何在本地运行。",
  },
  {
    label: "检查代码",
    description: "检查核心逻辑与边界情况，先给出修复建议，不要直接改文件。",
    prompt: "请检查当前项目的核心代码，优先找出可能导致错误的逻辑或边界情况。按影响排序，注明文件位置并建议如何修复，先不要修改文件。",
  },
  {
    label: "添加测试",
    description: "按仓库现有风格补一处重要但未覆盖的测试。",
    prompt: "请检查项目现有的测试，找到一处重要但未覆盖的逻辑，按仓库现有风格补充测试，并告诉我如何运行它。",
  },
];

export function detectCommandTrigger(value: string, cursor: number): TriggerMatch | null {
  const safeCursor = Math.max(0, Math.min(cursor, value.length));
  const before = value.slice(0, safeCursor);
  const match = before.match(/(^|[\s\n])([/@])([^\s/@]*)$/u);
  if (!match) return null;
  const trigger = match[2] as CommandTrigger;
  const query = match[3] ?? "";
  const start = before.length - trigger.length - query.length;
  return { trigger, start, query };
}

export function activeSkills(config: SkillsConfigFile): SkillEntry[] {
  if (config.mode === "none") return [];
  if (config.mode === "all") return config.skills;
  return config.skills.filter((skill) => skill.enabled);
}

export function activeMcpServers(servers: McpServerEntry[]): McpServerEntry[] {
  return servers.filter((server) => server.enabled);
}

export function buildCommandItems(options: {
  skills: SkillEntry[];
  mcpServers: McpServerEntry[];
}): CommandItem[] {
  const items: CommandItem[] = [];

  for (const template of taskTemplates) {
    items.push({
      id: `prompt:${template.label}`,
      trigger: "/",
      label: template.label,
      description: template.description,
      insert: template.prompt,
      kind: "prompt",
    });
  }

  for (const mode of availableModes) {
    items.push({
      id: `mode:${mode}`,
      trigger: "/",
      label: modes[mode],
      description: `将本会话工具权限切换为「${modes[mode]}」。`,
      insert: "",
      kind: "action",
      action: "mode",
      mode,
    });
  }

  for (const skill of options.skills) {
    const description = skill.description.trim() || "使用已启用的 Skill。";
    items.push({
      id: `skill-slash:${skill.id}`,
      trigger: "/",
      label: skill.name,
      description,
      insert: `请按 Skill「${skill.name}」执行：${description}`,
      kind: "prompt",
    });
    items.push({
      id: `skill-at:${skill.id}`,
      trigger: "@",
      label: skill.name,
      description,
      insert: `@${skill.name} `,
      kind: "mention",
    });
  }

  for (const server of options.mcpServers) {
    const detail = server.transport === "stdio"
      ? `${server.command}${server.args.length ? ` ${server.args.join(" ")}` : ""}`
      : server.url || server.transport;
    items.push({
      id: `mcp:${server.id}`,
      trigger: "@",
      label: server.name,
      description: `优先使用 MCP「${server.name}」（${detail}）。`,
      insert: `@${server.name} `,
      kind: "mention",
    });
  }

  return items;
}

export function filterCommandItems(items: CommandItem[], trigger: CommandTrigger, query: string): CommandItem[] {
  const needle = query.trim().toLowerCase();
  return items
    .filter((item) => item.trigger === trigger)
    .filter((item) => {
      if (!needle) return true;
      return item.label.toLowerCase().includes(needle)
        || item.description.toLowerCase().includes(needle)
        || item.id.toLowerCase().includes(needle);
    })
    .slice(0, 12);
}

export function applyCommandItem(
  value: string,
  cursor: number,
  match: TriggerMatch,
  item: CommandItem,
): { value: string; cursor: number } {
  const after = value.slice(cursor);
  const nextValue = `${value.slice(0, match.start)}${item.insert}${after}`;
  const nextCursor = match.start + item.insert.length;
  return { value: nextValue, cursor: nextCursor };
}
