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

/**
 * Calendar day (`YYYY-MM-DD`) for an instant in the given zone.
 *
 * Daily stats are keyed by this string, so using UTC everywhere put late
 * evening actions on the next/previous day for most accounts.
 */
export function dayInTimeZone(
	date: Date,
	timeZone: string = DEFAULT_TIMEZONE,
): string {
	const zone = isTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
	try {
		const parts = new Intl.DateTimeFormat("en-CA", {
			timeZone: zone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).formatToParts(date);
		const year = parts.find((part) => part.type === "year")?.value;
		const month = parts.find((part) => part.type === "month")?.value;
		const day = parts.find((part) => part.type === "day")?.value;
		if (year && month && day) return `${year}-${month}-${day}`;
	} catch {
		// Fall through to UTC below.
	}
	return date.toISOString().slice(0, 10);
}
