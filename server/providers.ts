import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Router, type ErrorRequestHandler } from "express";
import {
  claudeModels, defaultProviderId, providerAuthLabels, type ProviderAuth, type ProviderConfig, type ProviderProfile,
} from "../shared/providers";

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

function envProvider(): StoredProvider {
  const token = process.env.ANTHROPIC_AUTH_TOKEN?.trim();
  return {
    id: defaultProviderId,
    name: "Anthropic · 环境变量",
    auth: token ? "bearer" : "api-key",
    apiKey: token || process.env.ANTHROPIC_API_KEY?.trim() || undefined,
    baseUrl: "",
    models: Object.keys(claudeModels),
  };
}

function toProfile({ apiKey, ...provider }: StoredProvider): ProviderProfile {
  return {
    ...provider,
    hasKey: Boolean(apiKey),
    source: provider.id === defaultProviderId ? "env" : "saved",
  };
}

function fromRow(row: Record<string, unknown>): StoredProvider {
  return {
    id: String(row.id),
    name: String(row.name),
    baseUrl: String(row.base_url),
    auth: row.auth as ProviderAuth,
    models: JSON.parse(String(row.models)),
    apiKey: typeof row.api_key === "string" ? row.api_key : undefined,
  };
}

class InvalidProvider extends Error {}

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
  const key = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (key && !/^[\x21-\x7e]{1,2048}$/.test(key)) throw new InvalidProvider("密钥格式有误。");

  const sameAuth = previous?.auth === auth && new URL(previous.baseUrl).origin === url.origin;
  const apiKey = auth === "none" ? undefined : key || (sameAuth ? previous?.apiKey : undefined);
  if (auth !== "none" && !apiKey) {
    throw new InvalidProvider(previous ? "变更 API 域名或认证方式后，请重新填写密钥。" : "请填写该提供商的 API 密钥。");
  }
  return { name, baseUrl, auth, models, apiKey };
}

export function openProviderStore(database: DatabaseSync) {
  const list = database.prepare("SELECT * FROM providers ORDER BY rowid");
  const load = database.prepare("SELECT * FROM providers WHERE id = ?");
  const insert = database.prepare(`
    INSERT INTO providers (id, name, base_url, auth, models, api_key) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const update = database.prepare("UPDATE providers SET name = ?, base_url = ?, auth = ?, models = ?, api_key = ? WHERE id = ?");
  const remove = database.prepare("DELETE FROM providers WHERE id = ?");
  function get(id: string) {
    const row = load.get(id);
    return row && fromRow(row);
  }
  function values(provider: StoredProvider) {
    return [provider.name, provider.baseUrl, provider.auth, JSON.stringify(provider.models), provider.apiKey ?? null] as const;
  }
  return {
    get: (id: string) => id === defaultProviderId ? envProvider() : get(id),
    list: () => [envProvider(), ...list.all().map(fromRow)].map(toProfile),
    create(body: unknown) {
      const provider = { ...parseProvider(body), id: randomUUID() };
      insert.run(provider.id, ...values(provider));
      return toProfile(provider);
    },
    update(id: string, body: unknown) {
      const previous = get(id);
      if (!previous) return;
      const provider = { ...parseProvider(body, previous), id };
      update.run(...values(provider), id);
      return toProfile(provider);
    },
    remove: (id: string) => remove.run(id).changes > 0,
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
  if (provider.id === defaultProviderId) {
    env.ANTHROPIC_API_KEY = provider.auth === "api-key" ? provider.apiKey : "";
    env.ANTHROPIC_AUTH_TOKEN = provider.auth === "bearer" ? provider.apiKey : "";
    return {
      // Resume would otherwise reuse the model stored by the previous provider.
      model: model === "default" ? env.ANTHROPIC_MODEL?.trim() || "default" : model,
      env, secret: provider.apiKey, claudePricing: !env.ANTHROPIC_BASE_URL,
    };
  }

  // Override the SDK's inference settings for this process only, including auxiliary model calls.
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
  if (!claudePricing) {
    Object.assign(env, {
      ANTHROPIC_MODEL: model,
      ANTHROPIC_DEFAULT_SONNET_MODEL: model,
      ANTHROPIC_DEFAULT_OPUS_MODEL: model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
      ANTHROPIC_DEFAULT_FABLE_MODEL: model,
      ANTHROPIC_SMALL_FAST_MODEL: model,
      CLAUDE_CODE_SUBAGENT_MODEL: model,
    });
  }
  return { model, env, secret: provider.apiKey, claudePricing };
}
