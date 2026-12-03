export type Theme = "system" | "light" | "dark";
export type FontFamily = "system" | "sans" | "serif" | "mono";
export type FontSize = "small" | "medium" | "large";

export interface AppPreferences {
  theme: Theme;
  fontFamily: FontFamily;
  fontSize: FontSize;
}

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

const defaultPreferences: AppPreferences = {
  theme: "system",
  fontFamily: "system",
  fontSize: "medium",
};

function isTheme(value: unknown): value is Theme {
  return value === "system" || value === "light" || value === "dark";
}

function isFontFamily(value: unknown): value is FontFamily {
  return value === "system" || value === "sans" || value === "serif" || value === "mono";
}

function isFontSize(value: unknown): value is FontSize {
  return value === "small" || value === "medium" || value === "large";
}

export function readPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(preferencesStorageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppPreferences>;
      return {
        theme: isTheme(parsed.theme) ? parsed.theme : defaultPreferences.theme,
        fontFamily: isFontFamily(parsed.fontFamily) ? parsed.fontFamily : defaultPreferences.fontFamily,
        fontSize: isFontSize(parsed.fontSize) ? parsed.fontSize : defaultPreferences.fontSize,
      };
    }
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
}

export function updatePreferences(patch: Partial<AppPreferences>): AppPreferences {
  const next = { ...readPreferences(), ...patch };
  writePreferences(next);
  applyPreferences(next);
  return next;
}

applyPreferences();
