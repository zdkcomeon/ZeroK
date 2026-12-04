import { deriveSessionTitle } from "../shared/protocol";
import type { openProviderStore } from "./providers";

type ProviderStore = ReturnType<typeof openProviderStore>;
type StoredProvider = NonNullable<ReturnType<ProviderStore["get"]>>;

export interface TitleSourceParts {
  prompt: string;
  reply?: string;
}

const titleSystemPrompt = `你是会话标题助手。根据用户消息（及可选助手回复）生成一个简短中文会话标题。
要求：
1. 只输出标题本身，不要引号、句号、解释或前后缀。
2. 6–16 个汉字为宜，最多 20 个字符；抓住任务主题或目标，不要复述原话。
3. 像 Codex / Claude 的聊天标题：名词短语或短动宾，例如「了解项目结构」「修复登录超时」「自我介绍」。
4. 不要出现「关于」「会话」「聊天」「问题」「帮我」等空泛词；不要复述身份口号或模型名。`;

function clampTitle(value: string, maxChars = 20): string {
  const cleaned = value
    .replace(/^[\s"'「」『』《》【】\[\]()（）]+|[\s"'「」『』《》【】\[\]()（）。.!！?？]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  return chars.length <= maxChars ? cleaned : `${chars.slice(0, maxChars).join("")}…`;
}

function extractReplySnippet(reply?: string): string {
  if (!reply) return "";
  return reply
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

/** 无模型时的启发式标题：抓主题，不做原话截断拼接。 */
export function heuristicSessionTitle(parts: TitleSourceParts, maxChars = 18): string {
  const prompt = parts.prompt.trim();
  if (!prompt) return "新任务";
  const firstLine = prompt.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? prompt;
  const compact = firstLine
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/^(你是谁|你是什么|自我介绍|介绍一下你自己|你叫什么)/u.test(compact)
    || /你是.*(模型|谁|什么|助手)/u.test(compact)
    || /自我介绍一下/u.test(compact)) {
    return "自我介绍";
  }
  if (/(浏览|了解|介绍|讲讲|看看).{0,16}(项目|仓库|代码库|代码结构|目录结构)/u.test(compact)) {
    return "了解项目";
  }
  if (/(添加|补充|编写|写).{0,10}测试/u.test(compact)) return "添加测试";
  if (/(检查|审查|review).{0,12}(代码|逻辑|实现)/iu.test(compact)) return "检查代码";
  if (/(修复|修一下|fix|排查).{0,20}/u.test(compact)) {
    const topic = compact.replace(/^(请|麻烦|帮我|我想要?|能否|可以|帮忙)+/u, "").trim();
    return deriveSessionTitle(topic || "修复问题", maxChars);
  }

  const apiMatch = compact.match(/\/(?:api\/)?[A-Za-z0-9_./-]{6,}/);
  if (apiMatch) {
    const segment = apiMatch[0].split("/").filter(Boolean).at(-1);
    if (segment) return clampTitle(`接口 ${segment}`, maxChars);
  }

  const stripped = compact
    .replace(/^(请|麻烦|帮我|我想要?|能否|可以|帮忙)+/u, "")
    .replace(/[。.!！?？].*$/u, "")
    .trim();
  return deriveSessionTitle(stripped || compact, maxChars);
}

function authHeaders(provider: StoredProvider): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (provider.auth === "api-key" && provider.apiKey) headers["x-api-key"] = provider.apiKey;
  else if (provider.auth === "bearer" && provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  else if (provider.auth === "none") headers.authorization = "Bearer ollama";
  return headers;
}

function messagesUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/v1/messages`;
}

async function requestModelTitle(
  provider: StoredProvider,
  model: string,
  parts: TitleSourceParts,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const prompt = parts.prompt.trim().slice(0, 1_200);
  if (!prompt) return undefined;
  const reply = extractReplySnippet(parts.reply);
  const userContent = reply
    ? `用户消息：\n${prompt}\n\n助手回复摘要：\n${reply}\n\n请给出会话标题：`
    : `用户消息：\n${prompt}\n\n请给出会话标题：`;

  const url = messagesUrl(provider.baseUrl);
  const startedAt = Date.now();
  console.info(`session_title.llm_request_started providerId=${provider.id} model=${model} promptChars=${prompt.length}`);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: authHeaders(provider),
      signal,
      body: JSON.stringify({
        model,
        max_tokens: 64,
        temperature: 0.2,
        system: titleSystemPrompt,
        messages: [{ role: "user", content: userContent }],
      }),
    });
    const raw = await response.text();
    if (!response.ok) {
      console.warn(`session_title.llm_request_failed providerId=${provider.id} status=${response.status} elapsedMs=${Date.now() - startedAt} bodyChars=${raw.length}`);
      return undefined;
    }
    let parsed: { content?: Array<{ type?: string; text?: string }> };
    try {
      parsed = JSON.parse(raw) as typeof parsed;
    } catch {
      console.warn(`session_title.llm_parse_failed providerId=${provider.id} elapsedMs=${Date.now() - startedAt}`);
      return undefined;
    }
    const text = parsed.content
      ?.filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text ?? "")
      .join("")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    const title = text ? clampTitle(text) : "";
    if (!title) {
      console.warn(`session_title.llm_empty_title providerId=${provider.id} elapsedMs=${Date.now() - startedAt}`);
      return undefined;
    }
    console.info(`session_title.llm_request_ok providerId=${provider.id} titleLength=${title.length} elapsedMs=${Date.now() - startedAt}`);
    return title;
  } catch (error) {
    console.warn(`session_title.llm_request_error providerId=${provider.id} elapsedMs=${Date.now() - startedAt}`, error);
    return undefined;
  }
}

function pickProvider(
  store: ProviderStore,
  preferred?: { providerId?: string; model?: string },
): { provider: StoredProvider; model: string } | undefined {
  if (preferred?.providerId) {
    const provider = store.get(preferred.providerId);
    if (provider && (provider.auth === "none" || provider.apiKey)) {
      const model = preferred.model && provider.models.includes(preferred.model)
        ? preferred.model
        : provider.models[0];
      if (model) return { provider, model };
    }
  }
  for (const profile of store.list()) {
    const provider = store.get(profile.id);
    if (!provider || (provider.auth !== "none" && !provider.apiKey) || !provider.models[0]) continue;
    return { provider, model: provider.models[0] };
  }
  return undefined;
}

/** 优先用配置好的模型生成主题标题；失败时回退启发式。 */
export async function generateSessionTitle(options: {
  providers: ProviderStore;
  parts: TitleSourceParts;
  preferred?: { providerId?: string; model?: string };
  signal?: AbortSignal;
}): Promise<{ title: string; source: "llm" | "heuristic" }> {
  const fallback = heuristicSessionTitle(options.parts);
  const picked = pickProvider(options.providers, options.preferred);
  if (!picked) {
    console.info(`session_title.fallback_heuristic reason=no_provider titleLength=${fallback.length}`);
    return { title: fallback, source: "heuristic" };
  }
  const llmTitle = await requestModelTitle(picked.provider, picked.model, options.parts, options.signal);
  if (!llmTitle) {
    console.info(`session_title.fallback_heuristic reason=llm_failed titleLength=${fallback.length}`);
    return { title: fallback, source: "heuristic" };
  }
  return { title: llmTitle, source: "llm" };
}
