import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "smol-toml";
import {
  defaultPreferences, normalizePreferences, type AppPreferences,
} from "../shared/preferences";
import {
  defaultPermissionRules, normalizePermissionRules, type PermissionRules,
} from "../shared/permissions";
import {
  defaultMcpConfig, defaultSkillsConfig, normalizeMcpConfig, normalizeSkillsConfig,
  type McpConfigFile, type SkillsConfigFile,
} from "../shared/extensions";
import { defaultProfile, normalizeProfile, type UserProfile } from "../shared/profile";
import type { ProviderAuth } from "../shared/providers";

/** Saved provider profile without secrets. Mirrors Codex-style config.toml entries. */
export interface ConfigProvider {
  id: string;
  name: string;
  base_url: string;
  auth: ProviderAuth;
  models: string[];
}

export interface ZeroKConfig {
  providers: ConfigProvider[];
  ui: AppPreferences;
  permissions: PermissionRules;
}

export interface ZeroKAuth {
  /** API keys keyed by provider id. Never write these into config.toml. */
  provider_keys: Record<string, string>;
}

export function zerokDir(dataRoot: string) {
  return join(dataRoot, ".zerok");
}

export function configPath(dataRoot: string) {
  return join(zerokDir(dataRoot), "config.toml");
}

export function authPath(dataRoot: string) {
  return join(zerokDir(dataRoot), "auth.json");
}

export function profilePath(dataRoot: string) {
  return join(zerokDir(dataRoot), "profile.json");
}

export function mcpPath(dataRoot: string) {
  return join(zerokDir(dataRoot), "mcp.json");
}

export function skillsPath(dataRoot: string) {
  return join(zerokDir(dataRoot), "skills.json");
}

function ensureZerokDir(dataRoot: string) {
  const dir = zerokDir(dataRoot);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function writeAtomic(path: string, contents: string, mode: number) {
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, contents, { encoding: "utf8", mode });
  chmodSync(temp, mode);
  renameSync(temp, path);
  chmodSync(path, mode);
}

function isProviderAuth(value: unknown): value is ProviderAuth {
  return value === "api-key" || value === "bearer" || value === "none";
}

function normalizeUi(value: unknown): AppPreferences {
  if (!value || typeof value !== "object") return { ...defaultPreferences };
  const row = value as Record<string, unknown>;
  return normalizePreferences({
    theme: row.theme,
    fontFamily: row.font_family ?? row.fontFamily,
    fontSize: row.font_size ?? row.fontSize,
    sidebarWidth: row.sidebar_width ?? row.sidebarWidth,
  });
}

function normalizeConfig(value: unknown): ZeroKConfig {
  if (!value || typeof value !== "object") {
    return { providers: [], ui: { ...defaultPreferences }, permissions: { ...defaultPermissionRules, allowlist: [], denylist: [] } };
  }
  const object = value as { providers?: unknown; ui?: unknown; permissions?: unknown };
  const raw = object.providers;
  const providers: ConfigProvider[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const id = typeof row.id === "string" ? row.id.trim() : "";
      const name = typeof row.name === "string" ? row.name.trim() : "";
      const baseUrl = typeof row.base_url === "string" ? row.base_url.trim() : "";
      const auth = row.auth;
      const models = Array.isArray(row.models)
        ? row.models.filter((model): model is string => typeof model === "string").map((model) => model.trim()).filter(Boolean)
        : [];
      if (!id || !name || !baseUrl || !isProviderAuth(auth) || models.length === 0) continue;
      providers.push({ id, name, base_url: baseUrl, auth, models });
    }
  }
  return {
    providers,
    ui: normalizeUi(object.ui),
    permissions: normalizePermissionRules(object.permissions),
  };
}

function normalizeAuth(value: unknown): ZeroKAuth {
  if (!value || typeof value !== "object") return { provider_keys: {} };
  const raw = (value as { provider_keys?: unknown }).provider_keys;
  if (!raw || typeof raw !== "object") return { provider_keys: {} };
  const provider_keys: Record<string, string> = {};
  for (const [id, key] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === "string" && key.trim()) provider_keys[id] = key.trim();
  }
  return { provider_keys };
}

export function readConfig(dataRoot: string): ZeroKConfig {
  const path = configPath(dataRoot);
  if (!existsSync(path)) {
    return { providers: [], ui: { ...defaultPreferences }, permissions: { ...defaultPermissionRules, allowlist: [], denylist: [] } };
  }
  try {
    return normalizeConfig(parse(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`user_config.config_read_failed path=${path}`, error);
    throw new Error("无法读取 config.toml，请检查文件格式。");
  }
}

export function writeConfig(dataRoot: string, config: ZeroKConfig) {
  ensureZerokDir(dataRoot);
  const body = stringify({
    ui: {
      theme: config.ui.theme,
      font_family: config.ui.fontFamily,
      font_size: config.ui.fontSize,
      sidebar_width: config.ui.sidebarWidth,
    },
    permissions: {
      allowlist: config.permissions.allowlist,
      denylist: config.permissions.denylist,
    },
    providers: config.providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      base_url: provider.base_url,
      auth: provider.auth,
      models: provider.models,
    })),
  });
  writeAtomic(configPath(dataRoot), `${body.trim()}\n`, 0o600);
}

export function readUiPreferences(dataRoot: string): AppPreferences {
  return readConfig(dataRoot).ui;
}

export function writeUiPreferences(dataRoot: string, preferences: AppPreferences) {
  const current = readConfig(dataRoot);
  writeConfig(dataRoot, { ...current, ui: preferences });
}

export function readPermissionRules(dataRoot: string): PermissionRules {
  return readConfig(dataRoot).permissions;
}

export function writePermissionRules(dataRoot: string, permissions: PermissionRules) {
  const current = readConfig(dataRoot);
  writeConfig(dataRoot, { ...current, permissions: normalizePermissionRules(permissions) });
}

export function readProfile(dataRoot: string): UserProfile {
  const path = profilePath(dataRoot);
  if (!existsSync(path)) return { ...defaultProfile };
  try {
    return normalizeProfile(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`user_config.profile_read_failed path=${path}`, error);
    throw new Error("无法读取 profile.json，请检查文件格式。");
  }
}

export function writeProfile(dataRoot: string, profile: UserProfile) {
  ensureZerokDir(dataRoot);
  writeAtomic(profilePath(dataRoot), `${JSON.stringify(normalizeProfile(profile), null, 2)}\n`, 0o600);
}

export function readMcpConfig(dataRoot: string): McpConfigFile {
  const path = mcpPath(dataRoot);
  if (!existsSync(path)) return { ...defaultMcpConfig, servers: [] };
  try {
    return normalizeMcpConfig(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`user_config.mcp_read_failed path=${path}`, error);
    throw new Error("无法读取 mcp.json，请检查文件格式。");
  }
}

export function writeMcpConfig(dataRoot: string, config: McpConfigFile) {
  ensureZerokDir(dataRoot);
  writeAtomic(mcpPath(dataRoot), `${JSON.stringify(normalizeMcpConfig(config), null, 2)}\n`, 0o600);
}

export function readSkillsConfig(dataRoot: string): SkillsConfigFile {
  const path = skillsPath(dataRoot);
  if (!existsSync(path)) return { ...defaultSkillsConfig, skills: [] };
  try {
    return normalizeSkillsConfig(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`user_config.skills_read_failed path=${path}`, error);
    throw new Error("无法读取 skills.json，请检查文件格式。");
  }
}

export function writeSkillsConfig(dataRoot: string, config: SkillsConfigFile) {
  ensureZerokDir(dataRoot);
  writeAtomic(skillsPath(dataRoot), `${JSON.stringify(normalizeSkillsConfig(config), null, 2)}\n`, 0o600);
}

export function readAuth(dataRoot: string): ZeroKAuth {
  const path = authPath(dataRoot);
  if (!existsSync(path)) return { provider_keys: {} };
  try {
    return normalizeAuth(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`user_config.auth_read_failed path=${path}`, error);
    throw new Error("无法读取 auth.json，请检查文件格式。");
  }
}

export function writeAuth(dataRoot: string, auth: ZeroKAuth) {
  ensureZerokDir(dataRoot);
  writeAtomic(authPath(dataRoot), `${JSON.stringify(auth, null, 2)}\n`, 0o600);
}

export function saveProviderFiles(dataRoot: string, providers: ConfigProvider[], keys: Record<string, string>) {
  const current = readConfig(dataRoot);
  writeConfig(dataRoot, { providers, ui: current.ui, permissions: current.permissions });
  writeAuth(dataRoot, { provider_keys: keys });
}
