import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import { Alert, Button, Card, CardBody, CardHeader } from "@/components/ui";
import {
	cancelJobFn,
	getJobChallengeFn,
	retryVerificationFn,
} from "@/functions/jobs.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";

interface Challenge {
	reason: string;
	message: string | null;
	pageUrl: string | null;
	screenshot: string | null;
}

/**
 * Instagram sometimes answers a login with a check a headless worker cannot
 * solve, such as “Confirm you're human” or a reCAPTCHA. The worker parks the
 * job and sends a screenshot of the page; this card explains what the user has
 * to do, then starts a visible login check whose live browser view is rendered
 * on the account page. The user completes the check there, in the worker's
 * real session, and the worker continues on its own.
 */
export function SecurityCheckCard({
	accountId,
	jobId,
	username,
	message,
}: {
	accountId: string;
	jobId: string;
	username: string;
	message: string | null;
}) {
	const cancelJob = useServerFn(cancelJobFn);
	const retryVerification = useServerFn(retryVerificationFn);
	const getChallenge = useServerFn(getJobChallengeFn);
	const { pending, error, run } = useMutationAction();
	const { t } = useI18n();
	const [challenge, setChallenge] = useState<Challenge | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		getChallenge({ data: { jobId } })
			.then((value) => {
				if (!cancelled) setChallenge((value as Challenge | null) ?? null);
			})
			.catch(() => {
				if (!cancelled) setChallenge(null);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [getChallenge, jobId]);

	const reason = challenge?.reason ?? "challenge";
	const isSuspended = reason === "suspended";
	const isRecaptcha = reason === "recaptcha";

	const title = isSuspended
		? t({
				fa: "تأیید انسان بودن در اینستاگرام",
				en: "Instagram human verification",
			})
		: isRecaptcha
			? t({ fa: "کپچای اینستاگرام", en: "Instagram reCAPTCHA" })
			: t({
					fa: "بررسی امنیتی اینستاگرام",
					en: "Instagram security check",
				});

	const intro = isSuspended
		? t(
				{
					fa: "اینستاگرام از @{username} می‌خواهد تأیید کند که انسان است. این بررسی به نشست مرورگر ورکر تعلق دارد.",
					en: "Instagram is asking @{username} to confirm the account is human. This check belongs to the worker's browser session.",
				},
				{ username },
			)
		: isRecaptcha
			? t({
					fa: "اینستاگرام یک کپچا نشان داده است. این بررسی به نشست مرورگر ورکر تعلق دارد.",
					en: "Instagram is showing a reCAPTCHA. This check belongs to the worker's browser session.",
				})
			: t({
					fa: "اینستاگرام یک بررسی امنیتی نشان داده که باید در نشست مرورگر ورکر کامل شود.",
					en: "Instagram is showing a security check that must be completed in the worker's browser session.",
				});

	const checkLabel = isSuspended
		? t({
				fa: "مرحله «Confirm you're human»",
				en: "the “Confirm you're human” step",
			})
		: isRecaptcha
			? t({ fa: "کپچا", en: "the reCAPTCHA" })
			: t({ fa: "بررسی امنیتی", en: "the security check" });

	const steps = [
		t(
			{
				fa: "دکمه «تلاش دوباره تأیید» را بزنید. نمای زنده مرورگر ورکر همان بالای همین صفحه باز می‌شود؛ {check} را روی همان تصویر کامل کنید.",
				en: "Press “Retry verification”. A live view of the worker's browser opens on this page; complete {check} directly in that image.",
			},
			{ check: checkLabel },
		),
		t({
			fa: "بررسی را در مرورگر خودتان انجام ندهید؛ نشست اینستاگرام باید در مرورگر ورکر ساخته شود.",
			en: "Do not complete the check in your own browser; the Instagram session has to be created in the worker's browser.",
		}),
		t({
			fa: "اگر نمای زنده باز نشد، دستگاه ورکر را بررسی کنید یا با پشتیبانی تماس بگیرید.",
			en: "If the live view does not appear, check the worker machine or contact support.",
		}),
	];

	async function retry() {
		await run(async () => {
			// Keep parked growth runs. A successful login check requeues runs
			// that were parked at the login step, so the user does not have to
			// start the growth run again after solving the check.
			await retryVerification({ data: { accountId } });
		});
	}

	// The challenge URL belongs to the worker's session, so it must never be
	// opened in the dashboard user's own browser. There is nothing for them to
	// do there; the live view talks to the worker's real browser instead.

	return (
		<Card>
			<CardHeader
				title={title}
				description={t({
					fa: "ورکر متوقف شده تا شما این مرحله را انجام دهید.",
					en: "The worker stopped so you can complete this step.",
				})}
			/>
			<CardBody>
				<Stack spacing={2}>
					<Alert tone="warning">{challenge?.message ?? message ?? intro}</Alert>

					<Alert tone="info">
						{t(
							{
								fa: "این بررسی متعلق به @{username} است. «تلاش دوباره تأیید» را بزنید و بررسی را روی نمای زنده مرورگر ورکر کامل کنید. انجام آن در مرورگر خودتان نشست ورکر را نمی‌سازد.",
								en: "This check belongs to @{username}. Press “Retry verification” and complete the check in the live view of the worker's browser. Completing it in your own browser does not create the worker's session.",
							},
							{ username },
						)}
					</Alert>

					<Typography variant="body2" color="text.secondary">
						{intro}
					</Typography>

					<Box
						sx={{
							display: "flex",
							justifyContent: "center",
							alignItems: "center",
							minHeight: 120,
							border: "1px solid",
							borderColor: "divider",
							borderRadius: 2,
							overflow: "hidden",
							backgroundColor: "action.hover",
						}}
					>
						{loading ? (
							<Stack spacing={1} sx={{ alignItems: "center", p: 3 }}>
								<CircularProgress size={22} />
								<Typography variant="caption" color="text.secondary">
									{t({
										fa: "در حال دریافت تصویر صفحه…",
										en: "Loading the page screenshot…",
									})}
								</Typography>
							</Stack>
						) : challenge?.screenshot ? (
							<Box
								component="img"
								src={challenge.screenshot}
								alt={t({
									fa: "تصویر صفحه بررسی امنیتی اینستاگرام",
									en: "Screenshot of the Instagram security check",
								})}
								sx={{
									display: "block",
									width: "100%",
									maxHeight: 420,
									objectFit: "contain",
								}}
							/>
						) : (
							<Typography
								variant="caption"
								color="text.secondary"
								sx={{ p: 3, textAlign: "center" }}
							>
								{t({
									fa: "تصویری از صفحه ذخیره نشده است. مراحل بالا را دنبال کنید.",
									en: "No screenshot was saved. Follow the steps above.",
								})}
							</Typography>
						)}
					</Box>

					<Box component="ol" sx={{ m: 0, pl: 2.5 }}>
						{steps.map((step) => (
							<Typography
								key={step}
								component="li"
								variant="body2"
								color="text.secondary"
								sx={{ mb: 0.5 }}
							>
								{step}
							</Typography>
						))}
					</Box>

					{error ? <Alert>{error}</Alert> : null}

					<Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
						<Button loading={pending} onClick={retry}>
							{t({
								fa: "تلاش دوباره تأیید",
								en: "Retry verification",
							})}
						</Button>
						<Button
							variant="outline"
							loading={pending}
							onClick={() => run(() => cancelJob({ data: { jobId } }))}
						>
							{t({ fa: "لغو این کار", en: "Cancel this job" })}
						</Button>
					</Stack>

					<Typography variant="caption" color="text.secondary">
						{t({
							fa: "تلاش دوباره یک بررسی ورود تازه اجرا می‌کند و نمای زنده مرورگر ورکر بالای همین صفحه باز می‌شود. بررسی را همان‌جا کامل کنید؛ ورکر خودکار نشست را تأیید می‌کند و کار را ادامه می‌دهد.",
							en: "Retry runs a fresh login check and opens the live view of the worker's browser above. Complete the check there; the worker verifies the session and continues the job automatically.",
						})}
					</Typography>
				</Stack>
			</CardBody>
		</Card>
	);
}
