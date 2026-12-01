/** Shared, dependency-free time-zone constants. */

/**
 * Plain (non-httpOnly) cookie holding the user's IANA time zone. The client
 * sets it from the browser so the server can render timestamps in the same
 * zone on later page loads (and so React hydration stays deterministic).
 */
export const TIMEZONE_COOKIE = "growly_tz";

/** Fallback used when no valid time-zone cookie is present. */
export const DEFAULT_TIMEZONE = "UTC";

/**
 * True when `value` is a time zone `Intl` accepts. We validate by attempting
 * to build a formatter, which is exactly the capability formatting relies on.
 */
export function isTimeZone(value: unknown): value is string {
	if (typeof value !== "string" || value.length === 0 || value.length > 64) {
		return false;
	}
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: value });
		return true;
	} catch {
		return false;
	}
}
