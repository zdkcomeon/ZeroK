import { isThinkingEffort, type ThinkingEffort } from "./protocol";

export type Theme = "system" | "light" | "dark";
export type FontFamily = "system" | "sans" | "serif" | "mono";
export type FontSize = "small" | "medium" | "large";
export type GitPublishAction = "commit" | "commit-and-push";

export const defaultSidebarWidth = 248;
export const minSidebarWidth = 200;
export const maxSidebarWidth = 480;

/** 应用设置。读取时返回当前值，更新时可只提交要修改的字段。 */
export interface AppPreferences {
  /** `theme` 是颜色主题，默认 system。 */
  theme: Theme;
  /** `fontFamily` 是界面字体，默认 system。 */
  fontFamily: FontFamily;
  /** `fontSize` 是界面字号档位，默认 medium。 */
  fontSize: FontSize;
  /** `sidebarWidth` 是桌面端侧栏宽度，单位像素，取 200 到 480，默认 248。 */
  sidebarWidth: number;
  /** `thinkingEffort` 是输入框记住的思考档位，取 default、low、medium、high、xhigh 或 max，默认 default。 */
  thinkingEffort: ThinkingEffort;
  /** `gitPublishAction` 是输入框记住的提交方式，默认提交并推送。 */
  gitPublishAction: GitPublishAction;
}

export const defaultPreferences: AppPreferences = {
  theme: "system",
  fontFamily: "system",
  fontSize: "medium",
  sidebarWidth: defaultSidebarWidth,
  thinkingEffort: "default",
  gitPublishAction: "commit-and-push",
};

export function isTheme(value: unknown): value is Theme {
  return value === "system" || value === "light" || value === "dark";
}

export function isFontFamily(value: unknown): value is FontFamily {
  return value === "system" || value === "sans" || value === "serif" || value === "mono";
}

export function isGitPublishAction(value: unknown): value is GitPublishAction {
  return value === "commit" || value === "commit-and-push";
}

export function isFontSize(value: unknown): value is FontSize {
  return value === "small" || value === "medium" || value === "large";
}

export function normalizeSidebarWidth(value: unknown): number {
  const raw = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(raw)) return defaultSidebarWidth;
  return Math.round(Math.min(maxSidebarWidth, Math.max(minSidebarWidth, raw)));
}

export function normalizePreferences(value: unknown): AppPreferences {
  if (!value || typeof value !== "object") return { ...defaultPreferences };
  const row = value as Record<string, unknown>;
  return {
    theme: isTheme(row.theme) ? row.theme : defaultPreferences.theme,
    fontFamily: isFontFamily(row.fontFamily) ? row.fontFamily : defaultPreferences.fontFamily,
    fontSize: isFontSize(row.fontSize) ? row.fontSize : defaultPreferences.fontSize,
    sidebarWidth: normalizeSidebarWidth(row.sidebarWidth ?? row.sidebar_width),
    thinkingEffort: isThinkingEffort(row.thinkingEffort) ? row.thinkingEffort : defaultPreferences.thinkingEffort,
    gitPublishAction: isGitPublishAction(row.gitPublishAction) ? row.gitPublishAction : defaultPreferences.gitPublishAction,
  };
}
