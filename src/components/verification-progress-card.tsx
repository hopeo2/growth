import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";

import { Alert, Button, Card, CardBody, CardHeader } from "@/components/ui";
import { cancelJobFn } from "@/functions/jobs.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";

/**
 * Shown while the worker is waiting in a visible Firefox window for the user
 * to complete an Instagram human check. The job is still running, so the card
 * explains what is happening and keeps a spinner visible instead of leaving
 * the user with an apparently stuck progress bar.
 */
export function VerificationProgressCard({
	jobId,
	reason,
	message,
	username,
}: {
	jobId: string;
	reason: string;
	message: string | null;
	username: string;
}) {
	const cancelJob = useServerFn(cancelJobFn);
	const { pending, error, run } = useMutationAction();
	const { t } = useI18n();

	const checkLabel =
		reason === "recaptcha"
			? t({ fa: "کپچا", en: "reCAPTCHA" })
			: reason === "suspended"
				? t({
						fa: "مرحله «Confirm you're human»",
						en: "the “Confirm you're human” step",
					})
				: t({ fa: "بررسی امنیتی", en: "security check" });

	return (
		<Card>
			<CardHeader
				title={t({
					fa: "در حال انجام تأیید اینستاگرام",
					en: "Instagram verification in progress",
				})}
				description={t({
					fa: "ورکر خودکار ادامه می‌دهد؛ لازم نیست صفحه را ببندید.",
					en: "The worker continues automatically; you can leave this page open.",
				})}
			/>
			<CardBody>
				<Stack spacing={2}>
					<Alert tone="info">
						{message ??
							t(
								{
									fa: "اینستاگرام برای @{username} یک {check} نشان داده است. پنجره فایرفاکس روی دستگاه ورکر باز شده؛ بررسی را همان‌جا کامل کنید.",
									en: "Instagram is showing {check} for @{username}. A Firefox window is open on the worker machine; complete it there.",
								},
								{ username, check: checkLabel },
							)}
					</Alert>

					<Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
						<CircularProgress size={24} thickness={5} />
						<Box>
							<Typography variant="body2" sx={{ fontWeight: 600 }}>
								{t({
									fa: "منتظر تکمیل تأیید توسط شما…",
									en: "Waiting for you to complete the check…",
								})}
							</Typography>
							<Typography variant="caption" color="text.secondary">
								{t({
									fa: "پس از تکمیل، ورکر به‌صورت خودکار وارد می‌شود و کار را ادامه می‌دهد.",
									en: "Once it is done, the worker signs in and continues the job on its own.",
								})}
							</Typography>
						</Box>
					</Stack>

					{error ? <Alert>{error}</Alert> : null}

					<Box>
						<Button
							variant="outline"
							loading={pending}
							onClick={() => run(() => cancelJob({ data: { jobId } }))}
						>
							{t({ fa: "لغو این کار", en: "Cancel this job" })}
						</Button>
					</Box>
				</Stack>
			</CardBody>
		</Card>
	);
}
