import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

import { DEFAULT_LANG, isLang, LANGUAGE_COOKIE } from "@/lib/i18n";

/**
 * Read the language chosen by the user from its cookie so the server can render
 * the first paint in the right language and text direction.
 */
export const getLanguageFn = createServerFn({ method: "GET" }).handler(
	async () => {
		const value = getCookie(LANGUAGE_COOKIE);
		return isLang(value) ? value : DEFAULT_LANG;
	},
);
