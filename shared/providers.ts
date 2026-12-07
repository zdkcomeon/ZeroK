import { thinkingEfforts, type ThinkingEffort } from "./protocol";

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

/** 模型提供商的非密钥设置。 */
export interface ProviderConfig {
  /** `name` 是列表中的提供商名称，必填，1–60 个字符。 */
  name: string;
  /** `baseUrl` 是支持 Anthropic Messages API 的 HTTP(S) 基础地址，必填。 */
  baseUrl: string;
  /** `auth` 必填，取 api-key、bearer 或 none。 */
  auth: ProviderAuth;
  /** `models` 是提供商支持的模型 ID 数组，必填，1–50 项。 */
  models: string[];
  /** `contextWindows` 可选，按 models 中的模型 ID 声明自定义模型的上限，单位 token。旧版内置模型覆盖值会转换为使用窗口。 */
  contextWindows?: Record<string, number>;
  /** `contextSettings` 可选，按 models 中的模型 ID 保存窗口和自动压缩设置。省略某个模型时使用推荐配置。 */
  contextSettings?: Record<string, ModelContextSettings>;
}

/** 单个模型用于运行的上下文配置。 */
export interface ModelContextSettings {
  /** `windowTokens` 可选，应用使用的窗口大小，单位 token，在 SDK 允许的最小值和模型上限之间。 */
  windowTokens?: number;
  /** `compactionPercent` 可选，达到使用窗口的整数百分比时触发自动压缩。可选范围取决于窗口大小，省略时由 SDK 决定。 */
  compactionPercent?: number;
}

/** 返回给界面的提供商资料。 */
export interface ProviderProfile extends ProviderConfig {
  /** `id` 是提供商 UUID。 */
  id: string;
  /** `hasKey` 表示是否已保存 API 密钥。 */
  hasKey: boolean;
}

/** 创建或更新提供商的请求，省略配置映射时保留同一端点的已有设置，传入空对象则清除该映射。 */
export interface ProviderInput extends ProviderConfig {
  /** `apiKey` 是对应认证方式的密钥，编辑同一域名和认证方式时可以省略以保留旧值。 */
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

const defaultEffortOnly = ["default"] as const;
const lowHighMaxEfforts = ["default", "low", "high", "max"] as const;
const fullContext = 1_000_000;
const standardContext = 200_000;
const claudeFullEffortModels = new Set([
  "default", "opus", "sonnet", "haiku",
  "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5",
  "claude-opus-5", "claude-sonnet-5", "claude-opus-4-8", "claude-opus-4-7",
  "claude-fable-5", "claude-fable-5-1", "claude-fable-5-2",
]);

function modelDefaults(baseUrl: string | undefined, model: string): {
  windowTokens: number;
  recommendedWindowTokens?: number;
  efforts?: readonly ThinkingEffort[];
} | undefined {
  switch (baseUrl?.replace(/\/+$/, "")) {
    case "https://api.anthropic.com": {
      const id = model.replace(/\[1m\]$/, "");
      if (claudeFullEffortModels.has(id)) return { windowTokens: fullContext, efforts: thinkingEfforts };
      if (id === "claude-opus-4-6" || id === "claude-sonnet-4-6") {
        return { windowTokens: model.endsWith("[1m]") ? fullContext : standardContext, efforts: ["default", "low", "medium", "high", "max"] };
      }
      if (id === "claude-opus-4-5-20251101" || id === "claude-opus-4-5") {
        return { windowTokens: standardContext, efforts: ["default", "low", "medium", "high"] };
      }
      if (["claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-sonnet-4-5", "claude-sonnet-4-5-20250929"].includes(id)) {
        return { windowTokens: standardContext };
      }
      break;
    }
    case "https://api.deepseek.com/anthropic":
      if (model === "deepseek-flash" || model === "deepseek-v4-pro") return { windowTokens: 1_048_576, efforts: lowHighMaxEfforts };
      break;
    case "https://open.bigmodel.cn/api/anthropic":
    case "https://api.z.ai/api/anthropic":
      if (model === "glm-5.4" || model === "glm-5.4[1m]") {
        return { windowTokens: fullContext, recommendedWindowTokens: 512_000, efforts: lowHighMaxEfforts };
      }
      if (model === "glm-5.3-flash") return { windowTokens: fullContext, efforts: lowHighMaxEfforts };
      break;
    case "https://api.minimax.io/anthropic":
    case "https://api.minimax.cn/anthropic":
      if (model === "MiniMax-M3.1-Flash" || model === "MiniMax-M4") return { windowTokens: fullContext, efforts: thinkingEfforts };
      if (model === "MiniMax-M3") return { windowTokens: fullContext };
      break;
  }
}

export function modelThinkingEfforts(baseUrl: string | undefined, model: string): readonly ThinkingEffort[] {
  return modelDefaults(baseUrl, model)?.efforts ?? defaultEffortOnly;
}

export function isContextWindowTokens(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

const minimumAutoCompactWindow = 100_000;
// The bundled Claude Code reserves 20K output tokens and 13K for compaction on the supported model presets.
const autoCompactReserveTokens = 33_000;

export function modelContextPolicy(provider: Pick<ProviderConfig, "baseUrl" | "contextWindows" | "contextSettings">, model: string) {
  const defaults = modelDefaults(provider.baseUrl, model);
  const documentedWindowTokens = defaults?.windowTokens ?? null;
  const declaredWindow = provider.contextWindows?.[model];
  const modelWindowTokens = documentedWindowTokens ?? (isContextWindowTokens(declaredWindow) ? declaredWindow : null);
  const minimumWindowTokens = modelWindowTokens === null ? null : Math.min(modelWindowTokens, minimumAutoCompactWindow);
  const recommendedWindowTokens = defaults?.recommendedWindowTokens ?? modelWindowTokens;
  const settings = provider.contextSettings?.[model];
  const override = settings?.windowTokens;
  const hasWindowOverride = isContextWindowTokens(override) && minimumWindowTokens !== null
    && modelWindowTokens !== null && override >= minimumWindowTokens && override <= modelWindowTokens;
  const windowTokens = hasWindowOverride ? override : recommendedWindowTokens;
  const minimumPercent = windowTokens ? Math.ceil(100 * (minimumAutoCompactWindow - autoCompactReserveTokens) / windowTokens) : 100;
  const maximumPercent = windowTokens ? Math.floor(100 - 100 * autoCompactReserveTokens / windowTokens) : 0;
  const adjustable = minimumPercent < maximumPercent;
  const percent = settings?.compactionPercent;
  const compactionPercent = adjustable && typeof percent === "number" && Number.isInteger(percent)
    && percent >= minimumPercent && percent <= maximumPercent ? percent : null;
  const compactionThresholdTokens = compactionPercent !== null && windowTokens !== null
    ? Math.round(windowTokens * (compactionPercent / 100)) : null;
  const autoCompactWindowTokens = compactionThresholdTokens !== null
    ? compactionThresholdTokens + autoCompactReserveTokens
    : (hasWindowOverride || windowTokens !== modelWindowTokens) && windowTokens !== null && windowTokens >= minimumAutoCompactWindow ? windowTokens : null;
  return {
    documentedWindowTokens, modelWindowTokens, minimumWindowTokens, recommendedWindowTokens, windowTokens,
    minimumCompactionPercent: adjustable ? Math.max(1, minimumPercent) : null,
    maximumCompactionPercent: adjustable ? maximumPercent : null,
    compactionPercent, compactionThresholdTokens, autoCompactWindowTokens,
  };
}

export function providerIsReady(provider: ProviderProfile): boolean {
  return provider.auth === "none" || provider.hasKey;
}

export function modelLabel(_providerId: string, model: string): string {
  return Object.hasOwn(claudeModels, model) ? claudeModels[model] : model;
}
