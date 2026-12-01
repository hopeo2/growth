import { type Lang, localeFor } from "@/lib/i18n";
import { DEFAULT_TIMEZONE } from "@/lib/timezone";

export function cn(
	...classes: Array<string | false | null | undefined>
): string {
	return classes.filter(Boolean).join(" ");
}

const numberFormatter = new Intl.NumberFormat("en-US");

export function formatNumber(value: number | null | undefined): string {
	if (value === null || value === undefined) return "—";
	return numberFormatter.format(value);
}

export function formatCompact(value: number | null | undefined): string {
	if (value === null || value === undefined) return "—";
	return new Intl.NumberFormat("en-US", {
		notation: "compact",
		maximumFractionDigits: 1,
	}).format(value);
}

function toDate(value: Date | string | null | undefined): Date | null {
	if (!value) return null;
	const date = value instanceof Date ? value : new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(
	value: Date | string | null | undefined,
	lang: Lang = "en",
	timeZone: string = DEFAULT_TIMEZONE,
): string {
	const date = toDate(value);
	if (!date) return "—";
	return date.toLocaleString(localeFor(lang), {
		timeZone,
		year: "numeric",
		month: "short",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export function formatDay(
	value: Date | string | null | undefined,
	lang: Lang = "en",
	timeZone: string = DEFAULT_TIMEZONE,
): string {
	const date = toDate(value);
	if (!date) return "—";
	return date.toLocaleDateString(localeFor(lang), {
		timeZone,
		month: "short",
		day: "2-digit",
	});
}

export function relativeTime(
	value: Date | string | null | undefined,
	lang: Lang,
	now: number,
): string {
	const date = toDate(value);
	if (!date) return lang === "fa" ? "هرگز" : "never";
	const diffSeconds = Math.round((date.getTime() - now) / 1000);
	const formatter = new Intl.RelativeTimeFormat(lang === "fa" ? "fa" : "en", {
		numeric: "auto",
	});
	const thresholds: Array<[Intl.RelativeTimeFormatUnit, number]> = [
		["second", 60],
		["minute", 60],
		["hour", 24],
		["day", 30],
		["month", 12],
		["year", Number.POSITIVE_INFINITY],
	];
	let amount = diffSeconds;
	for (const [unit, limit] of thresholds) {
		if (Math.abs(amount) < limit)
			return formatter.format(Math.round(amount), unit);
		amount /= limit;
	}
	return formatter.format(Math.round(amount), "year");
}

export function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	return "Something went wrong";
}

export function initials(value: string): string {
	const trimmed = value.trim();
	if (!trimmed) return "?";
	return trimmed.slice(0, 2).toUpperCase();
}
