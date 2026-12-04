import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import { Alert, Button, Card, CardBody, CardHeader } from "@/components/ui";
import {
	cancelJobFn,
	enqueueJobFn,
	getJobChallengeFn,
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
 * job and sends a screenshot of the page; this card explains exactly what the
 * user has to do, then lets them retry with one click after they finish it in
 * their own browser.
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
	const enqueueJob = useServerFn(enqueueJobFn);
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
				fa: "دکمه «تلاش دوباره تأیید» را بزنید. اگر پنجره فایرفاکس روی دستگاه ورکر باز شد، {check} را همان‌جا کامل کنید؛ ورکر خودکار ادامه می‌دهد.",
				en: "Press “Retry verification”. If a Firefox window opens on the worker machine, complete {check} there; the worker continues automatically.",
			},
			{ check: checkLabel },
		),
		t(
			{
				fa: "اگر پنجره‌ای باز نشد، اینستاگرام را در یک پنجره ناشناس باز کنید و به @{username} وارد شوید.",
				en: "If no window opens, open Instagram in a private window and sign in as @{username}.",
			},
			{ username },
		),
		t(
			{
				fa: "{check} را کامل کنید، سپس به این صفحه برگردید و دوباره «تلاش دوباره تأیید» را بزنید.",
				en: "Complete {check}, then come back here and press “Retry verification” again.",
			},
			{ check: checkLabel },
		),
	];

	async function retry() {
		await run(async () => {
			await cancelJob({ data: { jobId } });
			await enqueueJob({ data: { accountId, type: "login_check" } });
		});
	}

	// Never open the worker's challenge URL: it is tied to the worker's
	// session. In a browser signed in to another Instagram account, that URL
	// can show the check for the wrong account. Send the user to the login
	// page and let them sign in as the account that needs verification.
	const instagramUrl = "https://www.instagram.com/accounts/login/";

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
								fa: "این بررسی متعلق به @{username} است. «تلاش دوباره تأیید» را بزنید؛ اگر پنجره فایرفاکس روی دستگاه ورکر باز شد، بررسی را همان‌جا کامل کنید تا ورکر خودکار ادامه دهد. در غیر این صورت اینستاگرام را در یک پنجره ناشناس باز کنید و به @{username} وارد شوید تا تأیید برای حساب دیگری انجام نشود.",
								en: "This check belongs to @{username}. Press “Retry verification”. If a Firefox window opens on the worker machine, complete the check there and the worker will continue automatically. Otherwise open Instagram in a private window and sign in as @{username}, so you don't complete the check for another account.",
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
							onClick={() =>
								window.open(instagramUrl, "_blank", "noopener,noreferrer")
							}
						>
							{t({
								fa: "باز کردن ورود اینستاگرام",
								en: "Open Instagram login",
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
						{t(
							{
								fa: "تلاش دوباره یک بررسی ورود تازه اجرا می‌کند. اگر پنجره‌ای روی دستگاه ورکر باز شود، بررسی را همان‌جا کامل کنید؛ وگرنه ابتدا با پنجره ناشناس به @{username} وارد شوید و سپس دوباره تلاش کنید.",
								en: "Retry runs a fresh login check. If a window opens on the worker machine, complete the check there; otherwise sign in as @{username} in a private window first, then retry.",
							},
							{ username },
						)}
					</Typography>
				</Stack>
			</CardBody>
		</Card>
	);
}
