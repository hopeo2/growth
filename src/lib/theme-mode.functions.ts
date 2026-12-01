import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

import {
	DEFAULT_THEME_MODE,
	isThemeMode,
	THEME_COOKIE,
} from "@/lib/theme-mode";

/**
 * Read the colour scheme chosen by the user from its cookie so the server can
 * render the first paint already in the right theme (no light flash).
 */
export const getThemeModeFn = createServerFn({ method: "GET" }).handler(
	async () => {
		const value = getCookie(THEME_COOKIE);
		return isThemeMode(value) ? value : DEFAULT_THEME_MODE;
	},
);
