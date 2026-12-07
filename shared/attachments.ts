/** 用户随任务一并提交的附件。 */

export const maxAttachmentCount = 5;
export const maxAttachmentBytes = 4 * 1024 * 1024;
export const maxAttachmentTotalBytes = 12 * 1024 * 1024;

const imageMimeTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export interface PromptAttachment {
  /** 附件 UUID。 */
  id: string;
  /** 原始文件名。 */
  name: string;
  /** MIME 类型，例如 image/png、application/pdf、text/plain。 */
  mimeType: string;
  /** 原始字节数。 */
  size: number;
  /** Base64 内容（不含 data: 前缀）。仅请求体携带；历史记录可省略。 */
  data?: string;
  /** 历史展示用的小图预览（data URL），仅图片可选。 */
  previewDataUrl?: string;
}

export type ImageMediaType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

export function isImageMimeType(value: string): value is ImageMediaType {
  return imageMimeTypes.has(value);
}

export function isPdfMimeType(value: string) {
  return value === "application/pdf";
}

export function isTextLikeMimeType(value: string, name = "") {
  if (value.startsWith("text/")) return true;
  if (value === "application/json" || value === "application/xml" || value === "application/javascript") return true;
  return /\.(md|markdown|txt|csv|tsv|json|ya?ml|toml|xml|html?|css|js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|swift|rb|php|sh|sql|log|env|gitignore|dockerignore)$/i
    .test(name);
}

export function isSupportedAttachment(mimeType: string, name: string) {
  return isImageMimeType(mimeType) || isPdfMimeType(mimeType) || isTextLikeMimeType(mimeType, name);
}

export function guessMimeType(name: string, fallback = "application/octet-stream") {
  const lower = name.toLowerCase();
  if (/\.jpe?g$/i.test(lower)) return "image/jpeg";
  if (/\.png$/i.test(lower)) return "image/png";
  if (/\.gif$/i.test(lower)) return "image/gif";
  if (/\.webp$/i.test(lower)) return "image/webp";
  if (/\.pdf$/i.test(lower)) return "application/pdf";
  if (/\.json$/i.test(lower)) return "application/json";
  if (/\.(md|markdown|txt|csv|tsv|log)$/i.test(lower)) return "text/plain";
  if (/\.(ya?ml|toml|xml|html?|css|js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|swift|rb|php|sh|sql)$/i.test(lower)) {
    return "text/plain";
  }
  return fallback;
}

function normalizeName(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/[/\\]/g, "_").slice(0, 180);
}

export function normalizePromptAttachment(value: unknown, options?: { requireData?: boolean }): PromptAttachment | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  const name = normalizeName(row.name);
  const size = typeof row.size === "number" && Number.isFinite(row.size) ? Math.max(0, Math.floor(row.size)) : -1;
  const mimeTypeRaw = typeof row.mimeType === "string" ? row.mimeType.trim().toLowerCase() : "";
  const mimeType = mimeTypeRaw || guessMimeType(name);
  const data = typeof row.data === "string" ? row.data.replace(/\s+/g, "") : undefined;
  const previewDataUrl = typeof row.previewDataUrl === "string" && row.previewDataUrl.startsWith("data:")
    ? row.previewDataUrl.slice(0, 200_000)
    : undefined;
  if (!id || !name || size < 0 || size > maxAttachmentBytes) return null;
  if (!isSupportedAttachment(mimeType, name)) return null;
  if (options?.requireData) {
    if (!data || data.length === 0) return null;
    const approxBytes = Math.floor(data.length * 0.75);
    if (approxBytes > maxAttachmentBytes + 64_000) return null;
  }
  return {
    id,
    name,
    mimeType,
    size,
    ...(data ? { data } : {}),
    ...(previewDataUrl ? { previewDataUrl } : {}),
  };
}

export function normalizePromptAttachments(value: unknown, options?: { requireData?: boolean }): PromptAttachment[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  if (value.length > maxAttachmentCount) return null;
  const attachments: PromptAttachment[] = [];
  let total = 0;
  const seen = new Set<string>();
  for (const item of value) {
    const attachment = normalizePromptAttachment(item, options);
    if (!attachment || seen.has(attachment.id)) return null;
    seen.add(attachment.id);
    total += attachment.size;
    if (total > maxAttachmentTotalBytes) return null;
    attachments.push(attachment);
  }
  return attachments;
}

/** 写入历史时去掉大体积 base64，保留元数据与可选预览。 */
export function attachmentsForStorage(attachments: PromptAttachment[]): PromptAttachment[] {
  return attachments.map((item) => ({
    id: item.id,
    name: item.name,
    mimeType: item.mimeType,
    size: item.size,
    ...(item.previewDataUrl ? { previewDataUrl: item.previewDataUrl } : {}),
  }));
}
