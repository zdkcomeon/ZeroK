export type Theme = "system" | "light" | "dark";
export type FontFamily = "system" | "sans" | "serif" | "mono";
export type FontSize = "small" | "medium" | "large";

export interface AppPreferences {
  theme: Theme;
  fontFamily: FontFamily;
  fontSize: FontSize;
}

export const defaultPreferences: AppPreferences = {
  theme: "system",
  fontFamily: "system",
  fontSize: "medium",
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

export function normalizePreferences(value: unknown): AppPreferences {
  if (!value || typeof value !== "object") return { ...defaultPreferences };
  const row = value as Record<string, unknown>;
  return {
    theme: isTheme(row.theme) ? row.theme : defaultPreferences.theme,
    fontFamily: isFontFamily(row.fontFamily) ? row.fontFamily : defaultPreferences.fontFamily,
    fontSize: isFontSize(row.fontSize) ? row.fontSize : defaultPreferences.fontSize,
  };
}
