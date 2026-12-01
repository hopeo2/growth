import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

import { DEFAULT_TIMEZONE, isTimeZone, TIMEZONE_COOKIE } from "@/lib/timezone";

/**
 * Read the time zone chosen by the browser from its cookie so the server can
 * render timestamps in the same zone as the client (no hydration mismatch).
 */
export const getTimeZoneFn = createServerFn({ method: "GET" }).handler(
	async () => {
		const value = getCookie(TIMEZONE_COOKIE);
		return isTimeZone(value) ? value : DEFAULT_TIMEZONE;
	},
);
