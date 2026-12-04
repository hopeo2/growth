/**
 * Tiny, dependency-free translation layer.
 *
 * The app ships in Persian (RTL) by default. Components call `t(...)` with
 * either a shared dictionary key (`t("nav.dashboard")`) or an inline
 * `{ fa, en }` pair (`t({ fa: "ذخیره", en: "Save" })`). Inline pairs keep
 * page-specific copy next to the markup, while the dictionary below holds the
 * strings that appear in many places (navigation, statuses, ...).
 */

export type Lang = "fa" | "en";

export const LANGS: ReadonlyArray<{ value: Lang; label: string }> = [
	{ value: "fa", label: "فارسی" },
	{ value: "en", label: "English" },
];

export const DEFAULT_LANG: Lang = "fa";

export const LANGUAGE_COOKIE = "growly_lang";

export type Translation = string | { fa: string; en: string };
export type TranslationVars = Record<string, string | number>;

export function isLang(value: unknown): value is Lang {
	return value === "fa" || value === "en";
}

export function dirFor(lang: Lang): "rtl" | "ltr" {
	return lang === "fa" ? "rtl" : "ltr";
}

export function localeFor(lang: Lang): string {
	return lang === "fa" ? "fa-IR" : "en-GB";
}

const DICTIONARY: Record<string, Translation> = {
	/* Navigation */
	"nav.dashboard": { fa: "داشبورد", en: "Dashboard" },
	"nav.accounts": { fa: "حساب‌ها", en: "Accounts" },
	"nav.settings": { fa: "تنظیمات رشد", en: "Growth settings" },
	"nav.targets": { fa: "اهداف", en: "Targets" },
	"nav.analytics": { fa: "تحلیل‌ها", en: "Analytics" },
	"nav.logs": { fa: "گزارش فعالیت", en: "Activity logs" },
	"nav.administration": { fa: "مدیریت", en: "Administration" },
	"nav.overview": { fa: "نمای کلی", en: "Overview" },
	"nav.users": { fa: "کاربران", en: "Users" },
	"nav.jobs": { fa: "کارها", en: "Jobs" },
	"nav.services": { fa: "سرویس‌ها", en: "Services" },
	"nav.logout": { fa: "خروج", en: "Log out" },
	"nav.openNavigation": { fa: "باز کردن منو", en: "Open navigation" },
	"nav.closeNavigation": { fa: "بستن منو", en: "Close navigation" },

	/* Shared words */
	"common.save": { fa: "ذخیره", en: "Save" },
	"common.cancel": { fa: "انصراف", en: "Cancel" },
	"common.close": { fa: "بستن", en: "Close" },
	"common.delete": { fa: "حذف", en: "Delete" },
	"common.add": { fa: "افزودن", en: "Add" },
	"common.never": { fa: "هرگز", en: "never" },
	"common.enabled": { fa: "فعال", en: "Enabled" },
	"common.disabled": { fa: "غیرفعال", en: "Disabled" },
	"common.retry": { fa: "تلاش دوباره", en: "Retry" },
	"common.viewAll": { fa: "مشاهده همه", en: "View all" },
	"common.optional": { fa: "اختیاری", en: "optional" },
	"common.administrator": { fa: "مدیر", en: "Administrator" },
	"common.member": { fa: "عضو", en: "Member" },
	"common.none": { fa: "—", en: "—" },
	"common.yes": { fa: "بله", en: "Yes" },
	"common.no": { fa: "خیر", en: "No" },
	"common.language": { fa: "زبان", en: "Language" },
	"common.switchToEnglish": { fa: "English", en: "فارسی" },

	/* Account + job statuses */
	"status.pending": { fa: "در انتظار", en: "Pending" },
	"status.active": { fa: "فعال", en: "Active" },
	"status.paused": { fa: "رشد متوقف", en: "Growth paused" },
	"status.error": { fa: "خطا", en: "Error" },
	"status.verification_required": {
		fa: "نیاز به تأیید",
		en: "Verification required",
	},
	"status.queued": { fa: "در صف", en: "Queued" },
	"status.running": { fa: "در حال اجرا", en: "Running" },
	"status.awaiting_code": { fa: "نیاز به کد", en: "Code required" },
	"status.security_check": { fa: "بررسی امنیتی", en: "Security check" },
	"status.succeeded": { fa: "موفق", en: "Succeeded" },
	"status.failed": { fa: "ناموفق", en: "Failed" },
	"status.canceled": { fa: "لغو شده", en: "Canceled" },
	"status.suspended": { fa: "معلق", en: "Suspended" },
	"status.online": { fa: "آنلاین", en: "Online" },
	"status.idle": { fa: "بیکار", en: "Idle" },
	"status.busy": { fa: "مشغول", en: "Busy" },
	"status.offline": { fa: "آفلاین", en: "Offline" },
	"role.user": { fa: "کاربر", en: "User" },
	"role.admin": { fa: "مدیر", en: "Admin" },

	/* Job types */
	"jobType.login_check": { fa: "بررسی ورود", en: "Login check" },
	"jobType.growth_run": { fa: "اجرای رشد", en: "Growth run" },
	"jobType.account_sync": { fa: "همگام‌سازی حساب", en: "Account sync" },

	/* Log actions */
	"action.like": { fa: "پسندیدن", en: "Like" },
	"action.follow": { fa: "دنبال کردن", en: "Follow" },
	"action.unfollow": { fa: "لغو دنبال کردن", en: "Unfollow" },
	"action.comment": { fa: "نظر", en: "Comment" },
	"action.story": { fa: "استوری", en: "Story" },
	"action.dm": { fa: "پیام مستقیم", en: "Direct message" },
	"action.login": { fa: "ورود", en: "Login" },
	"action.info": { fa: "اطلاع", en: "Info" },
	"action.warning": { fa: "هشدار", en: "Warning" },
	"action.error": { fa: "خطا", en: "Error" },
};

/** Translate a dictionary key or an inline `{ fa, en }` pair. */
export function translate(
	lang: Lang,
	value: Translation,
	vars?: TranslationVars,
): string {
	let text: string;
	if (typeof value === "string") {
		const entry = DICTIONARY[value];
		if (entry === undefined) {
			text = value;
		} else {
			text = typeof entry === "string" ? entry : entry[lang];
		}
	} else {
		text = value[lang];
	}

	if (vars) {
		for (const [name, replacement] of Object.entries(vars)) {
			text = text.replaceAll(`{${name}}`, String(replacement));
		}
	}
	return text;
}

const STATUS_KEYS: Record<string, string> = {
	pending: "status.pending",
	active: "status.active",
	paused: "status.paused",
	error: "status.error",
	verification_required: "status.verification_required",
	queued: "status.queued",
	running: "status.running",
	awaiting_code: "status.awaiting_code",
	security_check: "status.security_check",
	succeeded: "status.succeeded",
	failed: "status.failed",
	canceled: "status.canceled",
	suspended: "status.suspended",
	online: "status.online",
	idle: "status.idle",
	busy: "status.busy",
	offline: "status.offline",
	user: "role.user",
	admin: "role.admin",
};

export function statusText(status: string | null | undefined): Translation {
	if (!status) return "—";
	return STATUS_KEYS[status] ?? status;
}

const JOB_TYPE_KEYS: Record<string, string> = {
	login_check: "jobType.login_check",
	growth_run: "jobType.growth_run",
	account_sync: "jobType.account_sync",
};

export function jobTypeText(type: string | null | undefined): Translation {
	if (!type) return "—";
	return JOB_TYPE_KEYS[type] ?? type.replaceAll("_", " ");
}

const ACTION_KEYS: Record<string, string> = {
	like: "action.like",
	follow: "action.follow",
	unfollow: "action.unfollow",
	comment: "action.comment",
	story: "action.story",
	dm: "action.dm",
	login: "action.login",
	info: "action.info",
	warning: "action.warning",
	error: "action.error",
};

export function actionText(action: string | null | undefined): Translation {
	if (!action) return "—";
	return ACTION_KEYS[action] ?? action;
}
