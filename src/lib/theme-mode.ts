/** Shared, dependency-free theme-mode constants. */

export type ThemeMode = "light" | "dark";

export const DEFAULT_THEME_MODE: ThemeMode = "light";

export const THEME_COOKIE = "growly_theme";

export function isThemeMode(value: unknown): value is ThemeMode {
	return value === "light" || value === "dark";
}
