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

export interface SkillsConfigFile {
  /** all = 启用 Claude 发现到的全部技能；selected = 仅启用列表里勾选的；none = 关闭技能 */
  mode: "all" | "selected" | "none";
  skills: SkillEntry[];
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
