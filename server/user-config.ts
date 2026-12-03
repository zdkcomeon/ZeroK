import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "smol-toml";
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

function normalizeConfig(value: unknown): ZeroKConfig {
  if (!value || typeof value !== "object") return { providers: [] };
  const raw = (value as { providers?: unknown }).providers;
  if (!Array.isArray(raw)) return { providers: [] };
  const providers: ConfigProvider[] = [];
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
  return { providers };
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
  if (!existsSync(path)) return { providers: [] };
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
  writeConfig(dataRoot, { providers });
  writeAuth(dataRoot, { provider_keys: keys });
}
