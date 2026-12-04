export type Theme = "system" | "light" | "dark";
export type FontFamily = "system" | "sans" | "serif" | "mono";
export type FontSize = "small" | "medium" | "large";

export const defaultSidebarWidth = 248;
export const minSidebarWidth = 200;
export const maxSidebarWidth = 480;

export interface AppPreferences {
  theme: Theme;
  fontFamily: FontFamily;
  fontSize: FontSize;
  /** 桌面端侧栏宽度，单位像素；写入 `.zerok/config.toml` 的 `[ui].sidebar_width`。 */
  sidebarWidth: number;
}

export const defaultPreferences: AppPreferences = {
  theme: "system",
  fontFamily: "system",
  fontSize: "medium",
  sidebarWidth: defaultSidebarWidth,
};

export function isTheme(value: unknown): value is Theme {
  return value === "system" || value === "light" || value === "dark";
}

export function isFontFamily(value: unknown): value is FontFamily {
  return value === "system" || value === "sans" || value === "serif" || value === "mono";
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
  };
}
