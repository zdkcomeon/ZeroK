import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Router, type ErrorRequestHandler } from "express";
import {
  isContextWindowTokens, modelContextPolicy, providerAuthLabels, type ModelContextSettings,
  type ProviderAuth, type ProviderConfig, type ProviderProfile,
} from "../shared/providers";
import {
  type ConfigProvider, readAuth, readConfig, saveProviderFiles,
} from "./user-config";

interface StoredProvider extends ProviderConfig {
  id: string;
  apiKey?: string;
}

export interface ProviderRuntime {
  model: string;
  env: NodeJS.ProcessEnv;
  secret?: string;
  claudePricing: boolean;
}

function toProfile({ apiKey, ...provider }: StoredProvider): ProviderProfile {
  return {
    ...provider,
    hasKey: Boolean(apiKey),
  };
}

function fromConfig(provider: ConfigProvider, apiKey?: string): StoredProvider {
  const contextSettings = Object.fromEntries(Object.entries(provider.context_settings ?? {}).map(([model, setting]) => [
    model, { windowTokens: setting.window_tokens, compactionPercent: setting.compaction_percent },
  ]));
  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.base_url,
    auth: provider.auth,
    models: provider.models,
    ...migrateLegacyWindows(provider.base_url, provider.context_windows, contextSettings),
    apiKey,
  };
}

function toConfig(provider: StoredProvider): ConfigProvider {
  return {
    id: provider.id,
    name: provider.name,
    base_url: provider.baseUrl,
    auth: provider.auth,
    models: provider.models,
    ...(provider.contextWindows ? { context_windows: provider.contextWindows } : {}),
    ...(provider.contextSettings ? { context_settings: Object.fromEntries(Object.entries(provider.contextSettings).map(([model, setting]) => [
      model, {
        ...(setting.windowTokens !== undefined ? { window_tokens: setting.windowTokens } : {}),
        ...(setting.compactionPercent !== undefined ? { compaction_percent: setting.compactionPercent } : {}),
      },
    ])) } : {}),
  };
}

class InvalidProvider extends Error {}

function migrateLegacyWindows(baseUrl: string, contextWindows?: Record<string, number>, contextSettings?: Record<string, ModelContextSettings>) {
  const ceilings = { ...contextWindows };
  const settings = { ...contextSettings };
  for (const [model, tokens] of Object.entries(ceilings)) {
    const { documentedWindowTokens, minimumWindowTokens } = modelContextPolicy({ baseUrl }, model);
    if (documentedWindowTokens === null || minimumWindowTokens === null) continue;
    if (settings[model]?.windowTokens === undefined) {
      const windowTokens = Math.max(minimumWindowTokens, Math.min(tokens, documentedWindowTokens));
      settings[model] = { ...settings[model], windowTokens };
    }
    delete ceilings[model];
  }
  return {
    contextWindows: Object.keys(ceilings).length ? ceilings : undefined,
    contextSettings: Object.keys(settings).length ? settings : undefined,
  };
}

function parseContextSettings(value: unknown, baseUrl: string, models: string[], contextWindows?: Record<string, number>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InvalidProvider("请按模型填写上下文设置。");
  const entries: [string, ModelContextSettings][] = [];
  for (const [model, setting] of Object.entries(value)) {
    if (!models.includes(model) || !setting || typeof setting !== "object" || Array.isArray(setting)) {
      throw new InvalidProvider("上下文设置须对应已填写的模型 ID。");
    }
    const { windowTokens, compactionPercent } = setting as Record<string, unknown>;
    if (windowTokens === undefined && compactionPercent === undefined) continue;
    if (windowTokens !== undefined && !isContextWindowTokens(windowTokens)) {
      throw new InvalidProvider(`${model} 的使用窗口须为正整数。`);
    }
    if (compactionPercent !== undefined && (typeof compactionPercent !== "number" || !Number.isInteger(compactionPercent))) {
      throw new InvalidProvider(`${model} 的压缩阈值须为整数百分比。`);
    }
    const config: ModelContextSettings = { windowTokens, compactionPercent };
    const policy = modelContextPolicy({ baseUrl, contextWindows, contextSettings: { [model]: config } }, model);
    if (policy.modelWindowTokens === null) throw new InvalidProvider(`请先填写 ${model} 的模型上限。`);
    if (windowTokens !== undefined && (policy.minimumWindowTokens === null
      || windowTokens < policy.minimumWindowTokens || windowTokens > policy.modelWindowTokens)) {
      throw new InvalidProvider(`${model} 的使用窗口须在 ${policy.minimumWindowTokens} 到 ${policy.modelWindowTokens} tokens 之间。`);
    }
    if (compactionPercent !== undefined && policy.compactionPercent === null) {
      const range = policy.minimumCompactionPercent === null ? "当前窗口由 SDK 自动管理" : `须在 ${policy.minimumCompactionPercent}% 到 ${policy.maximumCompactionPercent}% 之间`;
      throw new InvalidProvider(`${model} 的压缩阈值${range}。`);
    }
    entries.push([model, config]);
  }
  return Object.fromEntries(entries);
}

function parseProvider(body: unknown, previous?: StoredProvider): Omit<StoredProvider, "id"> {
  if (!body || typeof body !== "object") throw new InvalidProvider("请填写提供商配置。");
  const input = body as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 60) throw new InvalidProvider("提供商名称须为 1–60 个字符。");
  if (typeof input.auth !== "string" || !Object.hasOwn(providerAuthLabels, input.auth)) {
    throw new InvalidProvider("请选择认证方式。");
  }
  const auth = input.auth as ProviderAuth;
  let url: URL;
  try {
    url = new URL(typeof input.baseUrl === "string" ? input.baseUrl.trim() : "");
  } catch {
    throw new InvalidProvider("请输入完整的 API Base URL。");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.href.length > 500) {
    throw new InvalidProvider("Base URL 须为 HTTP(S) 地址，请在认证字段填写密钥。");
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1(?:\/messages)?$/, "");
  const baseUrl = url.origin + path;
  if (!Array.isArray(input.models) || input.models.length === 0 || input.models.length > 50
    || !input.models.every((model) => typeof model === "string" && /^[^\s\x00-\x1f\x7f]{1,160}$/u.test(model.trim()))) {
    throw new InvalidProvider("请填写 1–50 个有效的模型 ID，每行一个。");
  }
  const models = Array.from(new Set<string>(input.models.map((id: string) => id.trim())));
  let contextWindows: ProviderConfig["contextWindows"];
  if (input.contextWindows !== undefined) {
    const limits = input.contextWindows;
    if (!limits || typeof limits !== "object" || Array.isArray(limits)) {
      throw new InvalidProvider("上下文窗口必须按模型 ID 提供。");
    }
    const entries = Object.entries(limits);
    if (entries.some(([model, tokens]) => !models.includes(model) || !isContextWindowTokens(tokens))) {
      throw new InvalidProvider("上下文窗口须对应已填写的模型 ID，Token 数须为正整数。");
    }
    if (entries.length) contextWindows = Object.fromEntries(entries);
  } else if (previous?.baseUrl === baseUrl && previous.contextWindows) {
    const entries = Object.entries(previous.contextWindows).filter(([model]) => models.includes(model));
    if (entries.length) contextWindows = Object.fromEntries(entries);
  }
  const contextSettings = input.contextSettings !== undefined
    ? parseContextSettings(input.contextSettings, baseUrl, models, contextWindows)
    : previous?.baseUrl === baseUrl
      ? Object.fromEntries(Object.entries(previous.contextSettings ?? {}).filter(([model]) => models.includes(model)))
      : undefined;
  const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (key && !/^[\x21-\x7e]{1,2048}$/.test(key)) throw new InvalidProvider("密钥格式有误。");

  const sameAuth = previous?.auth === auth && new URL(previous.baseUrl).origin === url.origin;
  const apiKey = auth === "none" ? undefined : key || (sameAuth ? previous?.apiKey : undefined);
  if (auth !== "none" && !apiKey) {
    throw new InvalidProvider(previous ? "变更 API 域名或认证方式后，请重新填写密钥。" : "请填写该提供商的 API 密钥。");
  }
  return { name, baseUrl, auth, models, ...migrateLegacyWindows(baseUrl, contextWindows, contextSettings), apiKey };
}

function loadSavedProviders(dataRoot: string): StoredProvider[] {
  const config = readConfig(dataRoot);
  const auth = readAuth(dataRoot);
  return config.providers.map((provider) => fromConfig(provider, auth.provider_keys[provider.id]));
}

function persistSavedProviders(dataRoot: string, providers: StoredProvider[]) {
  const keys: Record<string, string> = {};
  for (const provider of providers) {
    if (provider.apiKey) keys[provider.id] = provider.apiKey;
  }
  saveProviderFiles(dataRoot, providers.map(toConfig), keys);
  console.info(`user_config.providers_saved count=${providers.length} keyed=${Object.keys(keys).length}`);
}

/** One-time move of provider rows from SQLite into config.toml + auth.json. */
export function migrateProvidersFromDatabase(dataRoot: string, database: DatabaseSync) {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'providers'").get();
  if (!tables) return;

  const rows = database.prepare("SELECT * FROM providers ORDER BY rowid").all() as Record<string, unknown>[];
  const existing = loadSavedProviders(dataRoot);
  if (rows.length === 0) {
    database.exec("DROP TABLE providers");
    console.info("user_config.providers_migration_dropped_empty_table");
    return;
  }
  if (existing.length > 0) {
    database.exec("DROP TABLE providers");
    console.info(`user_config.providers_migration_skipped_existing_files sqliteRows=${rows.length} fileProviders=${existing.length}`);
    return;
  }

  const migrated: StoredProvider[] = rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    baseUrl: String(row.base_url),
    auth: row.auth as ProviderAuth,
    models: JSON.parse(String(row.models)) as string[],
    apiKey: typeof row.api_key === "string" ? row.api_key : undefined,
  }));
  persistSavedProviders(dataRoot, migrated);
  database.exec("DROP TABLE providers");
  console.info(`user_config.providers_migrated count=${migrated.length}`);
}

export function openProviderStore(dataRoot: string) {
  return {
    get(id: string) {
      return loadSavedProviders(dataRoot).find((provider) => provider.id === id);
    },
    list() {
      return loadSavedProviders(dataRoot).map(toProfile);
    },
    create(body: unknown) {
      const providers = loadSavedProviders(dataRoot);
      const provider = { ...parseProvider(body), id: randomUUID() };
      providers.push(provider);
      persistSavedProviders(dataRoot, providers);
      return toProfile(provider);
    },
    update(id: string, body: unknown) {
      const providers = loadSavedProviders(dataRoot);
      const index = providers.findIndex((provider) => provider.id === id);
      if (index < 0) return;
      const provider = { ...parseProvider(body, providers[index]), id };
      providers[index] = provider;
      persistSavedProviders(dataRoot, providers);
      return toProfile(provider);
    },
    remove(id: string) {
      const providers = loadSavedProviders(dataRoot);
      const next = providers.filter((provider) => provider.id !== id);
      if (next.length === providers.length) return false;
      persistSavedProviders(dataRoot, next);
      return true;
    },
  };
}

export function providerRoutes(store: ReturnType<typeof openProviderStore>) {
  const router = Router();
  router.get("/", (_req, res) => res.json(store.list()));
  router.post("/", (req, res) => {
    res.status(201).json(store.create(req.body));
  });
  router.put("/:id", (req, res) => {
    const updated = store.update(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: "找不到可编辑的提供商。" });
    return res.json(updated);
  });
  router.delete("/:id", (req, res) => {
    if (!store.remove(req.params.id)) return res.status(404).json({ error: "找不到可移除的提供商。" });
    return res.sendStatus(204);
  });
  const handleInvalidProvider: ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof InvalidProvider) res.status(400).json({ error: error.message });
    else next(error);
  };
  router.use(handleInvalidProvider);
  return router;
}

export function providerRuntime(provider: StoredProvider, model: string): ProviderRuntime {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  // Clear host Anthropic/Claude env so installed apps only use UI-saved provider credentials.
  for (const name of Object.keys(env)) {
    if (/^(ANTHROPIC_|CLAUDE_CODE_(USE_|SKIP_.*_AUTH|OAUTH_TOKEN|SUBAGENT_MODEL))/.test(name)) delete env[name];
  }
  const claudePricing = provider.baseUrl === "https://api.anthropic.com";
  Object.assign(env, {
    ANTHROPIC_BASE_URL: provider.baseUrl,
    ANTHROPIC_API_KEY: provider.auth === "api-key" ? provider.apiKey : "",
    ANTHROPIC_AUTH_TOKEN: provider.auth === "bearer" ? provider.apiKey : provider.auth === "none" ? "ollama" : "",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  });
  const context = modelContextPolicy(provider, model);
  if (context.autoCompactWindowTokens !== null) {
    env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(context.autoCompactWindowTokens);
    delete env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE;
  } else if (context.compactionPercent !== null) {
    env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = String(context.compactionPercent);
  }
  const maxContextTokens = context.windowTokens ?? context.modelWindowTokens;
  if (!claudePricing) {
    if (maxContextTokens !== null) env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(maxContextTokens);
    Object.assign(env, {
      ANTHROPIC_MODEL: model,
      ANTHROPIC_DEFAULT_SONNET_MODEL: model,
      ANTHROPIC_DEFAULT_OPUS_MODEL: model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      ANTHROPIC_DEFAULT_FABLE_MODEL: model,
      ANTHROPIC_SMALL_FAST_MODEL: model,
      CLAUDE_CODE_SUBAGENT_MODEL: model,
    });
  } else if (maxContextTokens !== null && maxContextTokens !== context.modelWindowTokens) {
    env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(maxContextTokens);
  }
  return { model, env, secret: provider.apiKey, claudePricing };
}
