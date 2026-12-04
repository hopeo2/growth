import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";

import { JobProgress } from "@/components/loading";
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
import { useNow } from "@/lib/now-react";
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
 * Once the account has a verified session, the login action and the
 * verification-code hint disappear: there is nothing left to do here.
 */
export function LoginStatusCard({
	accountId,
	status,
	lastLoginAt,
	lastError,
	activeJobStatus,
	activeJobProgress = 0,
}: {
	accountId: string;
	status: string;
	lastLoginAt: Date | string | null;
	lastError: string | null;
	activeJobStatus: string | null;
	activeJobProgress?: number;
}) {
	const enqueue = useServerFn(enqueueJobFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();
	const now = useNow();

	const loggedIn =
		Boolean(lastLoginAt) &&
		status !== "error" &&
		status !== "pending" &&
		status !== "verification_required";
	const busy = activeJobStatus ? BUSY_STATUSES.has(activeJobStatus) : false;
	const waitingForUser =
		activeJobStatus === "awaiting_code" || activeJobStatus === "security_check";

	const tone = loggedIn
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
		if (activeJobStatus === "queued") {
			return t({
				fa: "ورود در صف است و به‌محض آزاد شدن ورکر شروع می‌شود.",
				en: "The login is queued and will start as soon as the worker is free.",
			});
		}
		if (activeJobStatus === "running") {
			return t({
				fa: "ورود به حساب در حال انجام است.",
				en: "The account is signing in.",
			});
		}
		if (loggedIn) {
			if (status === "paused") {
				return t({
					fa: "ورود تأیید شده است، اما رشد این حساب متوقف است. برای ادامه، «ادامه رشد» را بزنید.",
					en: "Login is verified, but growth is paused for this account. Press “Resume growth” to continue.",
				});
			}
			return lastLoginAt
				? t(
						{
							fa: "ورود تأیید شده است. آخرین ورود {when}.",
							en: "Login verified. Last signed in {when}.",
						},
						{ when: relativeTime(lastLoginAt, lang, now) },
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
		if (status === "pending" && lastLoginAt) {
			return t({
				fa: "رمز عبور جدید ذخیره شد و در انتظار تأیید ورود است.",
				en: "The new password is saved and waiting to be verified.",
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
			<CardBody>
				<Stack spacing={2}>
					<Alert tone={tone}>{message}</Alert>
					{error ? <Alert>{error}</Alert> : null}

					{busy ? (
						<Stack spacing={1.25}>
							<Stack
								direction="row"
								spacing={1.25}
								sx={{ alignItems: "center" }}
							>
								<CircularProgress size={18} thickness={5} />
								<Typography variant="body2" color="text.secondary">
									{t({
										fa: "ورکر در حال کار روی این حساب است…",
										en: "The worker is working on this account…",
									})}
								</Typography>
							</Stack>
							<JobProgress
								progress={activeJobProgress}
								status={activeJobStatus}
							/>
						</Stack>
					) : null}

					{loggedIn ? (
						<Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
							<CheckCircleRoundedIcon color="success" fontSize="small" />
							<Typography variant="body2" color="text.secondary">
								{t({
									fa: "این حساب وارد شده است؛ نیازی به ورود دوباره نیست.",
									en: "This account is signed in; no login action is needed.",
								})}
							</Typography>
						</Stack>
					) : (
						<Stack spacing={1.25}>
							<Button
								loading={pending}
								disabled={busy}
								onClick={() =>
									run(() =>
										enqueue({ data: { accountId, type: "login_check" } }),
									)
								}
								sx={{ alignSelf: "flex-start" }}
							>
								{busy
									? t({ fa: "ورود در حال اجراست…", en: "Login in progress…" })
									: t({ fa: "ورود به حساب", en: "Login to account" })}
							</Button>
							{!waitingForUser ? (
								<Typography variant="caption" color="text.secondary">
									{t({
										fa: "اگر اینستاگرام کد تأیید بخواهد، همین‌جا از شما خواسته می‌شود.",
										en: "If Instagram asks for a verification code, you will be prompted right here.",
									})}
								</Typography>
							) : null}
						</Stack>
					)}

					{waitingForUser ? (
						<Typography variant="caption" color="warning.main">
							{t({
								fa: "برای ادامه، به کارت پایین صفحه بروید.",
								en: "Scroll to the card below to continue.",
							})}
						</Typography>
					) : null}
				</Stack>
			</CardBody>
		</Card>
	);
}
