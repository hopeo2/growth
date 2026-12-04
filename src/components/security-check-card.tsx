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
					fa: "اینستاگرام از @{username} می‌خواهد تأیید کند که انسان است. ورکر تا انجام این مرحله متوقف می‌ماند.",
					en: "Instagram is asking @{username} to confirm the account is human. The worker is paused until this is done.",
				},
				{ username },
			)
		: isRecaptcha
			? t({
					fa: "اینستاگرام یک کپچا نشان داده که مرورگر بدون پنجره ورکر نمی‌تواند آن را حل کند.",
					en: "Instagram is showing a reCAPTCHA. The worker's headless browser cannot solve it.",
				})
			: t({
					fa: "اینستاگرام یک بررسی امنیتی نشان داده که ورکر نمی‌تواند خودکار انجام دهد.",
					en: "Instagram is showing a security check the worker cannot complete automatically.",
				});

	const steps = isSuspended
		? [
				t({
					fa: "اینستاگرام را در یک مرورگر عادی یا اپلیکیشن باز کنید و به @{username} وارد شوید.",
					en: "Open Instagram in a normal browser or the app and sign in as @{username}.",
				}),
				t({
					fa: "مرحله «Confirm you're human» یا هر تأیید امنیتی دیگری را کامل کنید.",
					en: "Complete the “Confirm you're human” step or any other security prompt.",
				}),
				t({
					fa: "به این صفحه برگردید و «تأیید را انجام دادم — دوباره تلاش کن» را بزنید.",
					en: "Come back here and press “I completed it — retry”.",
				}),
			]
		: isRecaptcha
			? [
					t({
						fa: "اینستاگرام را در یک مرورگر عادی باز کنید و به @{username} وارد شوید.",
						en: "Open Instagram in a normal browser and sign in as @{username}.",
					}),
					t({
						fa: "کپچا و هر بررسی امنیتی که نمایش داده می‌شود را کامل کنید.",
						en: "Complete the reCAPTCHA and any security prompt shown.",
					}),
					t({
						fa: "به این صفحه برگردید و «تأیید را انجام دادم — دوباره تلاش کن» را بزنید.",
						en: "Come back here and press “I completed it — retry”.",
					}),
				]
			: [
					t({
						fa: "اینستاگرام را در یک مرورگر عادی باز کنید و به @{username} وارد شوید.",
						en: "Open Instagram in a normal browser and sign in as @{username}.",
					}),
					t({
						fa: "بررسی امنیتی نمایش‌داده‌شده را کامل کنید.",
						en: "Complete the security check Instagram is showing.",
					}),
					t({
						fa: "به این صفحه برگردید و دوباره تلاش کنید.",
						en: "Return here and retry.",
					}),
				];

	async function retry() {
		await run(async () => {
			await cancelJob({ data: { jobId } });
			await enqueueJob({ data: { accountId, type: "login_check" } });
		});
	}

	const instagramUrl =
		challenge?.pageUrl?.startsWith("https://www.instagram.com/") === true
			? challenge.pageUrl
			: "https://www.instagram.com/";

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
								fa: "تأیید را انجام دادم — دوباره تلاش کن",
								en: "I completed it — retry",
							})}
						</Button>
						<Button
							variant="outline"
							onClick={() =>
								window.open(instagramUrl, "_blank", "noopener,noreferrer")
							}
						>
							{t({ fa: "باز کردن اینستاگرام", en: "Open Instagram" })}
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
							fa: "پس از انجام تأیید، دوباره بررسی ورود اجرا می‌شود. اگر اینستاگرام هنوز بررسی را نشان دهد، همین کارت دوباره ظاهر می‌شود.",
							en: "Retry runs a fresh login check. If Instagram still shows the check, this card will appear again.",
						})}
					</Typography>
				</Stack>
			</CardBody>
		</Card>
	);
}
