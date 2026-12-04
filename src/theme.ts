import {
  defaultPreferences, defaultSidebarWidth, isFontFamily, isFontSize, isTheme, maxSidebarWidth,
  minSidebarWidth, normalizePreferences, normalizeSidebarWidth,
  type AppPreferences, type FontFamily, type FontSize, type Theme,
} from "../shared/preferences";
import { get, post } from "./api";

export type { AppPreferences, FontFamily, FontSize, Theme };
export { defaultSidebarWidth, maxSidebarWidth, minSidebarWidth, normalizeSidebarWidth };

export const preferencesStorageKey = "zerok.preferences";
/** @deprecated kept for migrating older installs */
export const themeStorageKey = "zerok.theme";

export const fontFamilyLabels: Record<FontFamily, string> = {
  system: "系统默认",
  sans: "无衬线",
  serif: "宋体",
  mono: "等宽",
};

export const fontSizeLabels: Record<FontSize, string> = {
  small: "偏小",
  medium: "标准",
  large: "偏大",
};

export const themeLabels: Record<Theme, string> = {
  system: "跟随系统",
  light: "白天",
  dark: "黑夜",
};

const fontStacks: Record<FontFamily, string> = {
  system: `-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`,
  sans: `"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif`,
  serif: `"Songti SC", "Noto Serif SC", "SimSun", "STSong", serif`,
  mono: `"SF Mono", Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace`,
};

export function readPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(preferencesStorageKey);
    if (raw) return normalizePreferences(JSON.parse(raw));
    const legacy = localStorage.getItem(themeStorageKey);
    if (isTheme(legacy)) return { ...defaultPreferences, theme: legacy };
  } catch {
    // Fall through to defaults when storage is unavailable.
  }
  return { ...defaultPreferences };
}

export function writePreferences(preferences: AppPreferences) {
  try {
    localStorage.setItem(preferencesStorageKey, JSON.stringify(preferences));
    localStorage.setItem(themeStorageKey, preferences.theme);
  } catch {
    // Keep the in-memory choice for this session.
  }
}

export function readTheme(): Theme {
  return readPreferences().theme;
}

export function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function applyPreferences(preferences: AppPreferences = readPreferences()) {
  applyTheme(preferences.theme);
  document.documentElement.dataset.fontFamily = preferences.fontFamily;
  document.documentElement.dataset.fontSize = preferences.fontSize;
  document.documentElement.style.setProperty("--ui-font", fontStacks[preferences.fontFamily]);
  document.documentElement.style.setProperty("--sidebar-width", `${normalizeSidebarWidth(preferences.sidebarWidth)}px`);
}

export function updatePreferences(patch: Partial<AppPreferences>): AppPreferences {
  const next = normalizePreferences({ ...readPreferences(), ...patch });
  writePreferences(next);
  applyPreferences(next);
  void persistPreferences(next).catch(() => {
    // Local cache remains; next successful sync will rewrite config.toml.
  });
  return next;
}

export async function loadPreferencesFromServer(): Promise<AppPreferences> {
  const local = readPreferences();
  const remote = normalizePreferences(await get<AppPreferences>("/preferences"));
  const remoteIsDefault = JSON.stringify(remote) === JSON.stringify(defaultPreferences);
  const localHasCustom = JSON.stringify(local) !== JSON.stringify(defaultPreferences);
  const next = remoteIsDefault && localHasCustom ? local : remote;
  writePreferences(next);
  applyPreferences(next);
  if (remoteIsDefault && localHasCustom) await persistPreferences(next);
  return next;
}

async function persistPreferences(preferences: AppPreferences) {
  await post("/preferences", preferences, "PUT");
}

applyPreferences();

export { isFontFamily, isFontSize, isTheme, normalizePreferences };
