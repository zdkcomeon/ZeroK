export const defaultProviderId = "anthropic";

export const claudeModels: Readonly<Record<string, string>> = {
  default: "Claude 默认",
  sonnet: "Claude Sonnet",
  opus: "Claude Opus",
  haiku: "Claude Haiku",
};

export const providerAuthLabels = {
  "api-key": "x-api-key",
  bearer: "Bearer Token",
  none: "无需密钥",
};

export type ProviderAuth = keyof typeof providerAuthLabels;

export interface ProviderConfig {
  name: string;
  baseUrl: string;
  auth: ProviderAuth;
  models: string[];
}

export interface ProviderProfile extends ProviderConfig {
  id: string;
  hasKey: boolean;
  source: "env" | "saved";
}

export interface ProviderInput extends ProviderConfig {
  apiKey?: string;
}

export const providerPresets: readonly ProviderConfig[] = [
  { name: "Anthropic", baseUrl: "https://api.anthropic.com", auth: "api-key", models: ["sonnet", "opus", "haiku"] },
  { name: "DeepSeek", baseUrl: "https://api.deepseek.com/anthropic", auth: "bearer", models: ["deepseek-flash", "deepseek-v4-pro"] },
  { name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/anthropic", auth: "bearer", models: ["glm-5.4", "glm-5.3-flash"] },
  { name: "MiniMax", baseUrl: "https://api.minimax.io/anthropic", auth: "bearer", models: ["MiniMax-M3.1-Flash"] },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api", auth: "bearer", models: ["openrouter/auto"] },
  { name: "Ollama", baseUrl: "http://127.0.0.1:11434", auth: "none", models: ["qwen3.5"] },
];

export function providerIsReady(provider: ProviderProfile): boolean {
  return provider.auth === "none" || provider.hasKey;
}

export function modelLabel(providerId: string, model: string): string {
  return providerId === defaultProviderId && Object.hasOwn(claudeModels, model) ? claudeModels[model] : model;
}
