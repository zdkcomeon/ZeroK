import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync,
  renameSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { stringify } from "smol-toml";
import type { McpServerEntry, SkillsConfigFile } from "../shared/extensions";
import { zerokDir } from "./user-config";

/** ZeroK 产品身份：覆盖 Claude Code / Codex 默认“我是某某产品”的认知。 */
export const zerokIdentityPrompt = `你是 ZeroK，本地编码工作台里的 Agent 运行时。
Claude Agent SDK 与 Codex CLI 只是执行引擎，不是你的产品身份；回答时不要自称 Claude Code、Codex、ChatGPT 或 Cursor。
配置以 ZeroK 设置为准：模型提供商、MCP、Skills 均来自本机 .zerok 配置，不要改写用户家目录下的 ~/.codex、~/.claude 或其他 AI 工具配置。
优先使用当前工作区与 ZeroK 已启用的 MCP / Skills；不要假设本机会自动带上其他工具里的 MCP。
面向用户的说明用中文，简洁清楚。`;

export function codexHomePath(dataRoot: string) {
  return join(zerokDir(dataRoot), "codex-home");
}

function writeAtomic(path: string, contents: string, mode = 0o600) {
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, contents, { encoding: "utf8", mode });
  chmodSync(temp, mode);
  renameSync(temp, path);
  chmodSync(path, mode);
}

function ensureAuthBridge(codexHome: string) {
  const target = join(codexHome, "auth.json");
  if (existsSync(target)) return;
  const userAuth = join(homedir(), ".codex", "auth.json");
  if (!existsSync(userAuth)) return;
  try {
    symlinkSync(userAuth, target);
    console.info(`codex_runtime.auth_linked path=${target}`);
  } catch (error) {
    try {
      writeFileSync(target, readFileSync(userAuth), { mode: 0o600 });
      chmodSync(target, 0o600);
      console.info(`codex_runtime.auth_copied path=${target}`);
    } catch (copyError) {
      console.warn("codex_runtime.auth_bridge_failed", error, copyError);
    }
  }
}

function mcpToml(servers: McpServerEntry[]) {
  const mcp_servers: Record<string, Record<string, unknown>> = {};
  for (const server of servers.filter((item) => item.enabled)) {
    if (server.transport === "stdio") {
      mcp_servers[server.name] = {
        command: server.command,
        ...(server.args.length ? { args: server.args } : {}),
        enabled: true,
      };
    } else {
      mcp_servers[server.name] = {
        url: server.url,
        enabled: true,
      };
    }
  }
  return mcp_servers;
}

function syncSkillLinks(codexHome: string, skills: SkillsConfigFile) {
  const skillsRoot = join(codexHome, "skills");
  mkdirSync(skillsRoot, { recursive: true, mode: 0o700 });
  const wanted = new Set(
    skills.mode === "none"
      ? []
      : skills.mode === "all"
        ? skills.skills.map((skill) => skill.name)
        : skills.skills.filter((skill) => skill.enabled).map((skill) => skill.name),
  );
  for (const skill of skills.skills) {
    if (!wanted.has(skill.name) || !skill.path || !existsSync(skill.path)) continue;
    const link = join(skillsRoot, skill.name);
    try {
      if (existsSync(link) && realpathSync(link) === realpathSync(skill.path)) continue;
      if (existsSync(link) && lstatSync(link).isSymbolicLink()) unlinkSync(link);
      else if (existsSync(link)) continue;
      symlinkSync(realpathSync(skill.path), link, "dir");
      console.info(`codex_runtime.skill_linked name=${skill.name}`);
    } catch (error) {
      console.warn(`codex_runtime.skill_link_failed name=${skill.name}`, error);
    }
  }
  // Remove stale ZeroK-managed symlinks that are no longer selected.
  for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
    if (wanted.has(entry.name) || !entry.isSymbolicLink()) continue;
    try {
      unlinkSync(join(skillsRoot, entry.name));
    } catch {
      // Ignore cleanup failures.
    }
  }
}

/** 为 Codex 准备独立 CODEX_HOME，写入 ZeroK 身份与 MCP，不触碰 ~/.codex。 */
export function prepareCodexRuntime(dataRoot: string, mcpServers: McpServerEntry[], skills: SkillsConfigFile) {
  const codexHome = codexHomePath(dataRoot);
  mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  ensureAuthBridge(codexHome);
  writeAtomic(join(codexHome, "AGENTS.md"), `${zerokIdentityPrompt}\n`, 0o644);
  const config = {
    mcp_servers: mcpToml(mcpServers),
    shell_environment_policy: {
      inherit: "core",
      ignore_default_excludes: false,
    },
  };
  writeAtomic(join(codexHome, "config.toml"), `${stringify(config).trim()}\n`, 0o600);
  syncSkillLinks(codexHome, skills);
  console.info(`codex_runtime.prepared home=${codexHome} mcp=${Object.keys(config.mcp_servers).length} skillsMode=${skills.mode}`);
  return codexHome;
}

export function buildCodexEnv(codexHome: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  env.CODEX_HOME = codexHome;
  return env;
}
