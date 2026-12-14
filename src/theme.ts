import {
  defaultPreferences, defaultSidebarWidth, isFontFamily, isFontSize, isTheme, maxSidebarWidth,
  minSidebarWidth, normalizePreferences, normalizeSidebarWidth,
  type AppPreferences, type FontFamily, type FontSize, type GitPublishAction, type Theme,
} from "../shared/preferences";
import { get, post } from "./api";

export type { AppPreferences, FontFamily, FontSize, GitPublishAction, Theme };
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

let fallbackPreferences = defaultPreferences;
let preferenceRevision = 0;
let preferenceSave = Promise.resolve();

export function readPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(preferencesStorageKey);
    if (raw) return normalizePreferences(JSON.parse(raw));
    const legacy = localStorage.getItem(themeStorageKey);
    if (isTheme(legacy)) return { ...defaultPreferences, theme: legacy };
  } catch {
    // Fall through to defaults when storage is unavailable.
  }
  return { ...fallbackPreferences };
}

export function writePreferences(preferences: AppPreferences) {
  fallbackPreferences = preferences;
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
  window.zerok?.setAppearance?.(theme);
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
  preferenceRevision++;
  writePreferences(next);
  applyPreferences(next);
  void persistPreferences(patch).catch(() => {
    // Keep the local choice until the next successful save or reload.
  });
  return next;
}

export async function loadPreferencesFromServer(): Promise<AppPreferences> {
  const revision = preferenceRevision;
  const local = readPreferences();
  const remote = normalizePreferences(await get<AppPreferences>("/preferences"));
  if (preferenceRevision !== revision) return readPreferences();
  const remoteIsDefault = JSON.stringify(remote) === JSON.stringify(defaultPreferences);
  const { theme, fontFamily, fontSize, sidebarWidth } = local;
  const appearance = { theme, fontFamily, fontSize, sidebarWidth };
  const next = remoteIsDefault ? { ...remote, ...appearance } : remote;
  writePreferences(next);
  applyPreferences(next);
  if (remoteIsDefault && JSON.stringify(next) !== JSON.stringify(remote)) await persistPreferences(appearance);
  return next;
}

function persistPreferences(patch: Partial<AppPreferences>) {
  const save = preferenceSave.then(async () => { await post("/preferences", patch, "PUT"); });
  preferenceSave = save.catch(() => undefined);
  return save;
}

applyPreferences();

export { isFontFamily, isFontSize, isTheme, normalizePreferences };
