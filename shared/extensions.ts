export type McpTransport = "stdio" | "sse" | "http";

export interface McpServerEntry {
  id: string;
  name: string;
  transport: McpTransport;
  /** stdio: executable; sse/http unused */
  command: string;
  /** space-separated or JSON array string for stdio args */
  args: string[];
  /** sse/http endpoint */
  url: string;
  enabled: boolean;
}

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  /** optional absolute path to a skill directory containing SKILL.md */
  path: string;
  enabled: boolean;
}

export interface McpConfigFile {
  servers: McpServerEntry[];
}

/** 从其他 AI 工具配置文件扫描到的 MCP（尚未写入 ZeroK）。 */
export interface DiscoveredMcpServer {
  /** 跨来源唯一键：sourceId:name */
  key: string;
  name: string;
  transport: McpTransport;
  command: string;
  args: string[];
  url: string;
  enabled: boolean;
  sourceId: string;
  sourceLabel: string;
  sourcePath: string;
  alreadyInstalled: boolean;
}

export interface McpDiscoverSource {
  id: string;
  label: string;
  path: string;
  found: boolean;
  serverCount: number;
  error?: string;
}

export interface McpDiscoverResult {
  sources: McpDiscoverSource[];
  servers: DiscoveredMcpServer[];
}

export interface SkillsConfigFile {
  /** all = 启用 Claude 发现到的全部技能；selected = 仅启用列表里勾选的；none = 关闭技能 */
  mode: "all" | "selected" | "none";
  skills: SkillEntry[];
}

/** 从其他 AI 工具技能目录扫描到的 Skill（尚未写入 ZeroK）。 */
export interface DiscoveredSkill {
  key: string;
  name: string;
  description: string;
  path: string;
  enabled: boolean;
  sourceId: string;
  sourceLabel: string;
  sourcePath: string;
  alreadyInstalled: boolean;
}

export interface SkillDiscoverSource {
  id: string;
  label: string;
  path: string;
  found: boolean;
  skillCount: number;
  error?: string;
}

export interface SkillDiscoverResult {
  sources: SkillDiscoverSource[];
  skills: DiscoveredSkill[];
}

export const defaultMcpConfig: McpConfigFile = { servers: [] };
export const defaultSkillsConfig: SkillsConfigFile = { mode: "selected", skills: [] };

const namePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function isTransport(value: unknown): value is McpTransport {
  return value === "stdio" || value === "sse" || value === "http";
}

function normalizeArgs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
}

/** 把外部工具里的 MCP 名称收敛成 ZeroK 可接受的标识。 */
export function sanitizeMcpName(raw: string): string | null {
  let name = raw.trim().replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "");
  if (!name) return null;
  if (!/^[a-zA-Z0-9]/.test(name)) name = `mcp-${name}`;
  name = name.slice(0, 64);
  return namePattern.test(name) ? name : null;
}

function inferTransport(row: Record<string, unknown>): McpTransport | null {
  const typed = typeof row.type === "string" ? row.type.trim().toLowerCase() : "";
  if (typed === "stdio" || typed === "sse" || typed === "http") return typed;
  if (typed === "streamablehttp" || typed === "streamable-http") return "http";
  if (typeof row.url === "string" && row.url.trim()) {
    const url = row.url.trim().toLowerCase();
    if (url.includes("/sse") || url.includes("transport=sse")) return "sse";
    return "http";
  }
  if (typeof row.command === "string" && row.command.trim()) return "stdio";
  return null;
}

/** 解析 Cursor / Claude / VS Code 等常见 mcpServers 或 servers 映射。 */
export function parseExternalMcpServers(
  value: unknown,
  meta: { sourceId: string; sourceLabel: string; sourcePath: string },
): Omit<DiscoveredMcpServer, "alreadyInstalled">[] {
  if (!value || typeof value !== "object") return [];
  const root = value as Record<string, unknown>;
  const map = (root.mcpServers && typeof root.mcpServers === "object" ? root.mcpServers
    : root.servers && typeof root.servers === "object" ? root.servers
      : null) as Record<string, unknown> | null;
  if (!map) return [];

  const servers: Omit<DiscoveredMcpServer, "alreadyInstalled">[] = [];
  for (const [rawName, rawServer] of Object.entries(map)) {
    if (!rawServer || typeof rawServer !== "object") continue;
    const row = rawServer as Record<string, unknown>;
    const name = sanitizeMcpName(rawName);
    if (!name) continue;
    const transport = inferTransport(row);
    if (!transport) continue;
    const command = typeof row.command === "string" ? row.command.trim() : "";
    const url = typeof row.url === "string" ? row.url.trim() : "";
    const args = normalizeArgs(row.args);
    const enabled = row.disabled === true || row.enabled === false ? false : true;
    if (transport === "stdio" && !command) continue;
    if ((transport === "sse" || transport === "http") && !url) continue;
    servers.push({
      key: `${meta.sourceId}:${name}`,
      name,
      transport,
      command,
      args,
      url,
      enabled,
      sourceId: meta.sourceId,
      sourceLabel: meta.sourceLabel,
      sourcePath: meta.sourcePath,
    });
  }
  return servers;
}

/** 从 Claude Code 的 ~/.claude.json 额外收集各项目下的 mcpServers。 */
export function parseClaudeCodeProjectServers(
  value: unknown,
  meta: { sourceId: string; sourceLabel: string; sourcePath: string },
): Omit<DiscoveredMcpServer, "alreadyInstalled">[] {
  if (!value || typeof value !== "object") return [];
  const projects = (value as { projects?: unknown }).projects;
  if (!projects || typeof projects !== "object") return [];
  const servers: Omit<DiscoveredMcpServer, "alreadyInstalled">[] = [];
  for (const [projectPath, project] of Object.entries(projects as Record<string, unknown>)) {
    if (!project || typeof project !== "object") continue;
    const found = parseExternalMcpServers(project, {
      ...meta,
      sourceLabel: `${meta.sourceLabel} · 项目`,
      sourcePath: `${meta.sourcePath}#${projectPath}`,
    });
    servers.push(...found);
  }
  return servers;
}

export function normalizeMcpServer(value: unknown): McpServerEntry | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const transport = isTransport(row.transport) ? row.transport : "stdio";
  const command = typeof row.command === "string" ? row.command.trim() : "";
  const url = typeof row.url === "string" ? row.url.trim() : "";
  const args = normalizeArgs(row.args);
  const enabled = row.enabled !== false;
  if (!id || !namePattern.test(name)) return null;
  if (transport === "stdio" && !command) return null;
  if ((transport === "sse" || transport === "http") && !url) return null;
  return { id, name, transport, command, args, url, enabled };
}

export function normalizeMcpConfig(value: unknown): McpConfigFile {
  if (!value || typeof value !== "object") return { ...defaultMcpConfig, servers: [] };
  const raw = (value as { servers?: unknown }).servers;
  if (!Array.isArray(raw)) return { ...defaultMcpConfig, servers: [] };
  const servers: McpServerEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const server = normalizeMcpServer(item);
    if (!server || seen.has(server.name)) continue;
    seen.add(server.name);
    servers.push(server);
  }
  return { servers };
}

export function normalizeSkill(value: unknown): SkillEntry | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  const name = typeof row.name === "string" ? row.name.trim() : "";
  const description = typeof row.description === "string" ? row.description.trim().slice(0, 200) : "";
  const path = typeof row.path === "string" ? row.path.trim() : "";
  const enabled = row.enabled !== false;
  if (!id || !name) return null;
  return { id, name: name.slice(0, 80), description, path, enabled };
}

export function normalizeSkillsConfig(value: unknown): SkillsConfigFile {
  if (!value || typeof value !== "object") return { ...defaultSkillsConfig, skills: [] };
  const row = value as { mode?: unknown; skills?: unknown };
  const mode = row.mode === "all" || row.mode === "none" || row.mode === "selected" ? row.mode : "selected";
  const skills: SkillEntry[] = [];
  const seen = new Set<string>();
  if (Array.isArray(row.skills)) {
    for (const item of row.skills) {
      const skill = normalizeSkill(item);
      if (!skill || seen.has(skill.name)) continue;
      seen.add(skill.name);
      skills.push(skill);
    }
  }
  return { mode, skills };
}

export function parseArgsInput(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return normalizeArgs(parsed);
    } catch {
      // Fall through to whitespace split.
    }
  }
  return trimmed.split(/\s+/).filter(Boolean);
}

/** 解析 SKILL.md 顶部 YAML frontmatter 的 name / description。 */
export function parseSkillFrontmatter(markdown: string): { name?: string; description?: string } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const body = match[1];
  const result: { name?: string; description?: string } = {};
  const lines = body.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const named = line.match(/^name:\s*(.*)$/);
    if (named) {
      result.name = named[1].trim().replace(/^['"]|['"]$/g, "");
      continue;
    }
    const described = line.match(/^description:\s*(.*)$/);
    if (!described) continue;
    let value = described[1].trim();
    if (value === ">" || value === ">|" || value === "|-" || value === "|" || value === ">-") {
      const chunks: string[] = [];
      while (index + 1 < lines.length && /^\s+/.test(lines[index + 1])) {
        index += 1;
        chunks.push(lines[index].trim());
      }
      value = chunks.join(" ").trim();
    } else {
      value = value.replace(/^['"]|['"]$/g, "");
    }
    result.description = value.slice(0, 200);
  }
  return result;
}
