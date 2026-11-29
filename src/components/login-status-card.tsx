import { useServerFn } from "@tanstack/react-start";

import {
	Alert,
	Badge,
	Button,
	Card,
	CardBody,
	CardHeader,
} from "@/components/ui";
import { enqueueJobFn } from "@/functions/jobs.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";
import { relativeTime } from "@/lib/utils";

const BUSY_STATUSES = new Set([
	"queued",
	"running",
	"awaiting_code",
	"security_check",
]);

/**
 * A single, obvious place to sign an Instagram account in.
 *
 * Adding an account already queues a login check, but users often cannot tell
 * whether the login worked or what to do next. This card states the current
 * situation and always offers a "Login to account" button.
 */
export function LoginStatusCard({
	accountId,
	status,
	lastLoginAt,
	lastError,
	activeJobStatus,
}: {
	accountId: string;
	status: string;
	lastLoginAt: Date | string | null;
	lastError: string | null;
	activeJobStatus: string | null;
}) {
	const enqueue = useServerFn(enqueueJobFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();

	const busy = activeJobStatus ? BUSY_STATUSES.has(activeJobStatus) : false;
	const waitingForUser =
		activeJobStatus === "awaiting_code" || activeJobStatus === "security_check";

	const tone =
		status === "active"
			? "success"
			: status === "error" || status === "suspended"
				? "error"
				: "warning";

	const message = (() => {
		if (activeJobStatus === "awaiting_code") {
			return t({
				fa: "ورکر منتظر کد تأییدی است که اینستاگرام فرستاده. کد را در کارت پایین صفحه وارد کنید.",
				en: "The worker is waiting for the verification code Instagram sent. Enter it in the card below.",
			});
		}
		if (activeJobStatus === "security_check") {
			return t({
				fa: "اینستاگرام یک بررسی امنیتی نشان داده که ورکر نمی‌تواند آن را حل کند. کارت پایین صفحه را ببینید.",
				en: "Instagram is showing a security check the worker cannot solve. See the card below.",
			});
		}
		if (activeJobStatus === "queued" || activeJobStatus === "running") {
			return t({
				fa: "ورود به حساب در حال انجام است. چند لحظه صبر کنید.",
				en: "The account is signing in. This can take a minute.",
			});
		}
		if (status === "active") {
			return lastLoginAt
				? t(
						{
							fa: "ورود تأیید شده است. آخرین ورود {when}.",
							en: "Login verified. Last signed in {when}.",
						},
						{ when: relativeTime(lastLoginAt, lang) },
					)
				: t({
						fa: "حساب فعال است.",
						en: "The account is active.",
					});
		}
		if (status === "verification_required") {
			return t({
				fa: "اینستاگرام برای این ورود به تأیید شما نیاز دارد.",
				en: "Instagram needs you to confirm this login.",
			});
		}
		if (status === "error" || status === "suspended") {
			return lastError
				? t(
						{
							fa: "آخرین ورود ناموفق بود: {error}",
							en: "The last login failed: {error}",
						},
						{ error: lastError },
					)
				: t({
						fa: "آخرین ورود ناموفق بود. دوباره تلاش کنید.",
						en: "The last login failed. Try again.",
					});
		}
		return t({
			fa: "این حساب هنوز وارد نشده است. برای شروع، روی «ورود به حساب» بزنید.",
			en: "This account has not signed in yet. Press “Login to account” to start.",
		});
	})();

	return (
		<Card>
			<CardHeader
				title={t({ fa: "ورود به حساب", en: "Account login" })}
				description={t({
					fa: "اتصال امن به اینستاگرام با استفاده از اطلاعات ذخیره‌شده.",
					en: "Sign in to Instagram with the saved credentials.",
				})}
				action={<Badge variant={status}>{t(statusText(status))}</Badge>}
			/>
			<CardBody className="space-y-3">
				<Alert tone={tone}>{message}</Alert>
				{error ? <Alert>{error}</Alert> : null}
				<div className="flex flex-wrap items-center gap-3">
					<Button
						loading={pending}
						disabled={busy}
						onClick={() =>
							run(() => enqueue({ data: { accountId, type: "login_check" } }))
						}
					>
						{busy
							? t({ fa: "ورود در حال اجراست…", en: "Login in progress…" })
							: t({ fa: "ورود به حساب", en: "Login to account" })}
					</Button>
					<p className="text-xs text-zinc-500">
						{t({
							fa: "اگر اینستاگرام کد تأیید بخواهد، همین‌جا از شما خواسته می‌شود.",
							en: "If Instagram asks for a verification code, you will be prompted right here.",
						})}
					</p>
				</div>
				{waitingForUser ? (
					<p className="text-xs text-amber-700">
						{t({
							fa: "برای ادامه، به کارت پایین صفحه بروید.",
							en: "Scroll to the card below to continue.",
						})}
					</p>
				) : null}
			</CardBody>
		</Card>
	);
}
