import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import {
	createFileRoute,
	Link,
	notFound,
	useRouter,
} from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";

import { JobProgress } from "@/components/loading";
import { LoginStatusCard } from "@/components/login-status-card";
import { RecentJobsCard } from "@/components/recent-jobs-card";
import { RunJobButton } from "@/components/run-job-button";
import { SecurityCheckCard } from "@/components/security-check-card";
import {
	Alert,
	Badge,
	Button,
	Card,
	CardBody,
	CardHeader,
	DetailRow,
	Field,
	Grid,
	Input,
	PageHeader,
	PageStack,
	StatCard,
	StatGrid,
} from "@/components/ui";
import { VerificationCodeForm } from "@/components/verification-code-form";
import { VerificationProgressCard } from "@/components/verification-progress-card";
import {
	deleteAccountFn,
	getAccountFn,
	updateAccountCredentialsFn,
	updateAccountFn,
} from "@/functions/accounts.functions";
import {
	cancelAccountJobsFn,
	cancelJobFn,
	getWorkerPresenceFn,
	listAccountJobsFn,
} from "@/functions/jobs.functions";
import { listActivityLogsFn } from "@/functions/logs.functions";
import { actionText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime, formatNumber } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/accounts/$accountId")({
	loader: async ({ params }) => {
		const [account, jobs, workerPresence, activity] = await Promise.all([
			getAccountFn({ data: { accountId: params.accountId } }),
			listAccountJobsFn({
				data: {
					accountId: params.accountId,
					jobPage: 1,
					jobPageSize: 4,
				},
			}),
			getWorkerPresenceFn(),
			listActivityLogsFn({
				data: { accountId: params.accountId, limit: 12 },
			}),
		]);
		if (!account) throw notFound();
		return { account, jobs, workerPresence, activity };
	},
	component: AccountDetailPage,
});

function AccountDetailPage() {
	const {
		account,
		jobs: jobsPage,
		workerPresence,
		activity,
	} = Route.useLoaderData();
	const router = useRouter();
	const updateAccount = useServerFn(updateAccountFn);
	const updateCredentials = useServerFn(updateAccountCredentialsFn);
	const deleteAccount = useServerFn(deleteAccountFn);
	const cancelJob = useServerFn(cancelJobFn);
	const cancelAccountJobs = useServerFn(cancelAccountJobsFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const [password, setPassword] = useState("");
	const [proxy, setProxy] = useState(account.proxyUrl ?? "");
	const [cancelingJobId, setCancelingJobId] = useState<string | null>(null);

	const activeJobs = jobsPage.activeJobs;
	const activeChallenge = jobsPage.activeChallenge;

	const queuedJobs = activeJobs.filter((job) => job.status === "queued").length;
	const awaitingJob = activeJobs.find((job) => job.status === "awaiting_code");
	const securityJob = activeJobs.find((job) => job.status === "security_check");
	const activeLoginJob = activeJobs.find((job) => job.type === "login_check");
	// When a parked run hands off to a visible login check, the live-view card
	// is the useful one; the old parked card would ask for a retry that is
	// already queued or running.
	const autoVerifyActive = activeJobs.some(
		(job) =>
			job.type === "login_check" &&
			(job.status === "queued" || job.status === "running"),
	);
	// Prefer the job that is actually executing over a newer queued one.
	const activeJob =
		activeJobs.find((job) => job.status === "running") ?? activeJobs[0];
	const hasActiveJob = activeJobs.length > 0;
	// Only a job that is really executing needs a fast poll. A queued job can
	// sit for a long time while no worker is online; refreshing it every two
	// seconds forever just loads the server for nothing.
	const jobIsExecuting = activeJobs.some(
		(job) =>
			job.status === "running" ||
			job.status === "awaiting_code" ||
			job.status === "security_check",
	);
	const waitingForWorker = queuedJobs > 0 && workerPresence.online === 0;

	// Keep the page live while the worker is doing something: the login status,
	// the verification card, the activity feed and the job table all update on
	// their own. Poll quickly while a job is executing, slowly while it is only
	// queued, and refresh immediately when the tab becomes visible again,
	// because browsers throttle timers in background tabs to about once a
	// minute.
	useEffect(() => {
		if (!hasActiveJob) return;
		const refresh = () => {
			if (document.visibilityState === "visible") void router.invalidate();
		};
		const timer = window.setInterval(refresh, jobIsExecuting ? 2000 : 10000);
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [hasActiveJob, jobIsExecuting, router]);

	async function handlePassword(event: FormEvent) {
		event.preventDefault();
		const ok = await run(() =>
			updateCredentials({ data: { accountId: account.id, password } }),
		);
		if (ok) setPassword("");
	}

	async function handleProxy(event: FormEvent) {
		event.preventDefault();
		await run(() =>
			updateAccount({
				data: {
					accountId: account.id,
					proxyUrl: proxy || undefined,
				},
			}),
		);
	}

	async function handleToggleStatus() {
		const next = account.status === "paused" ? "active" : "paused";
		// Pausing an account must also stop a job that is currently running,
		// not just hide the account from the scheduler.
		if (next === "paused") {
			const stopped = await run(() =>
				cancelAccountJobs({ data: { accountId: account.id } }),
			);
			if (!stopped) return;
		}
		await run(() =>
			updateAccount({
				data: {
					accountId: account.id,
					proxyUrl: account.proxyUrl ?? undefined,
					status: next,
				},
			}),
		);
	}

	async function handleStopJob() {
		// "Stop" should halt everything the account has in flight: the running
		// job, queued runs, and any job parked on a verification code.
		await run(() => cancelAccountJobs({ data: { accountId: account.id } }));
	}

	async function handleCancelJob(jobId: string) {
		setCancelingJobId(jobId);
		await run(() => cancelJob({ data: { jobId } }));
		setCancelingJobId(null);
	}

	async function handleDelete() {
		if (
			!window.confirm(
				t(
					{
						fa: "حساب @{username} حذف شود؟ این کار قابل بازگشت نیست.",
						en: "Delete @{username}? This cannot be undone.",
					},
					{ username: account.username },
				),
			)
		) {
			return;
		}
		const ok = await run(
			() => deleteAccount({ data: { accountId: account.id } }),
			// Do not re-run this page's loader after the account is gone: it
			// would throw notFound before we get a chance to leave the page.
			{ invalidate: false },
		);
		if (ok) await router.navigate({ to: "/accounts" });
	}

	return (
		<PageStack>
			<Box>
				<Link
					to="/accounts"
					style={{ textDecoration: "none", display: "inline-flex" }}
				>
					<Typography variant="body2" color="text.secondary">
						{lang === "fa" ? "→" : "←"} {t("nav.accounts")}
					</Typography>
				</Link>
			</Box>

			<PageHeader
				title={`\u200e@${account.username}`}
				description={t(
					{ fa: "اضافه شده در {date}", en: "Added {date}" },
					{ date: formatDateTime(account.createdAt, lang, timeZone) },
				)}
				action={
					<Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
						{hasActiveJob ? (
							<Button
								variant="danger"
								onClick={handleStopJob}
								loading={pending}
							>
								{t({ fa: "توقف اجرا", en: "Stop run" })}
							</Button>
						) : (
							<>
								<RunJobButton
									accountId={account.id}
									label={t({ fa: "اجرای رشد", en: "Run growth" })}
								/>
								{/* This is the growth master switch, not a run control.
								    It is only offered while no run is in flight; the
								    "Stop run" button above covers that case. The label
								    names growth explicitly so it is not mistaken for
								    stopping the current run. */}
								{account.growthEnabled || account.status === "paused" ? (
									<Button
										variant="outline"
										onClick={handleToggleStatus}
										loading={pending}
										title={
											account.status === "paused"
												? t({
														fa: "رشد زمان‌بندی‌شده این حساب را از سر می‌گیرد.",
														en: "Resumes scheduled growth for this account.",
													})
												: t({
														fa: "رشد زمان‌بندی‌شده این حساب را متوقف می‌کند. برای پایان دادن به یک اجرای در حال انجام از «توقف اجرا» استفاده کنید.",
														en: "Pauses scheduled growth for this account. To end a run that is already executing, use Stop run.",
													})
										}
									>
										{account.status === "paused"
											? t({ fa: "ادامه رشد", en: "Resume growth" })
											: t({ fa: "توقف رشد", en: "Pause growth" })}
									</Button>
								) : null}
							</>
						)}
					</Stack>
				}
			/>

			{hasActiveJob ? (
				<Card>
					<CardBody>
						<JobProgress
							progress={activeJob?.progress ?? 0}
							status={activeJob?.status ?? null}
							label={t({
								fa: "وضعیت زنده کار جاری",
								en: "Live status of the active job",
							})}
						/>
					</CardBody>
				</Card>
			) : null}

			{activeChallenge ? (
				<VerificationProgressCard
					jobId={activeChallenge.jobId}
					reason={activeChallenge.reason}
					message={activeChallenge.message}
					username={account.username}
				/>
			) : null}

			{error ? <Alert>{error}</Alert> : null}
			{waitingForWorker ? (
				<Alert tone="info">
					{t(
						{
							fa: "{count} کار در صف است، اما هیچ ورکری آنلاین نیست. ورکر را با دستور زیر اجرا کنید:",
							en: "{count} job(s) queued, but no worker is online to run them. Start the worker with",
						},
						{ count: queuedJobs },
					)}{" "}
					<code
						style={{
							background: "rgba(127,127,127,0.14)",
							padding: "2px 5px",
							borderRadius: 6,
							fontFamily: "monospace",
							fontSize: 12,
						}}
					>
						npm run worker
					</code>{" "}
					— {t({ fa: "راهنما:", en: "see" })}{" "}
					<code style={{ fontFamily: "monospace", fontSize: 12 }}>
						worker/README.md
					</code>
					.
				</Alert>
			) : null}

			<Card>
				<CardHeader
					title={t({
						fa: "اطلاعات پیج اینستاگرام",
						en: "Instagram page information",
					})}
					description={t({
						fa: "نام، بیو، تصویر و آمار ذخیره‌شده از اینستاگرام. برای دریافت مقادیر تازه، همگام‌سازی کنید.",
						en: "The name, bio, avatar and stats stored from Instagram. Sync to fetch fresh values.",
					})}
					action={
						!hasActiveJob ? (
							<RunJobButton
								accountId={account.id}
								type="account_sync"
								variant="outline"
								size="sm"
								label={t({
									fa: "همگام‌سازی از اینستاگرام",
									en: "Sync from Instagram",
								})}
							/>
						) : null
					}
				/>
				<CardBody>
					<Stack direction="row" spacing={2} sx={{ alignItems: "flex-start" }}>
						<Avatar
							src={account.profilePicUrl ?? undefined}
							alt={account.fullName ?? account.username}
							sx={{ width: 64, height: 64, flexShrink: 0 }}
						>
							{account.username.slice(0, 1).toUpperCase()}
						</Avatar>
						<Box sx={{ minWidth: 0, flex: 1 }}>
							<Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
								{account.fullName ?? `@${account.username}`}
							</Typography>
							<Typography
								variant="caption"
								color="text.secondary"
								dir="ltr"
								component="div"
							>
								@{account.username}
							</Typography>
							{account.bio ? (
								<Typography
									variant="body2"
									color="text.secondary"
									sx={{ mt: 0.75, whiteSpace: "pre-line" }}
								>
									{account.bio}
								</Typography>
							) : (
								<Typography
									variant="body2"
									color="text.secondary"
									sx={{ mt: 0.75 }}
								>
									{t({
										fa: "بیویی از اینستاگرام ذخیره نشده است. برای دریافت آن همگام‌سازی کنید.",
										en: "No bio stored yet. Sync to fetch it from Instagram.",
									})}
								</Typography>
							)}
							<Stack
								direction="row"
								spacing={2}
								sx={{ mt: 1, flexWrap: "wrap" }}
							>
								<Typography variant="caption" color="text.secondary">
									{t(
										{ fa: "{count} دنبال‌کننده", en: "{count} followers" },
										{ count: formatNumber(account.followers) },
									)}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{t(
										{ fa: "{count} دنبال‌شده", en: "{count} following" },
										{ count: formatNumber(account.following) },
									)}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{t(
										{ fa: "{count} پست", en: "{count} posts" },
										{ count: formatNumber(account.posts) },
									)}
								</Typography>
							</Stack>
							<Typography
								variant="caption"
								color="text.secondary"
								sx={{ display: "block", mt: 0.75 }}
							>
								{t(
									{ fa: "آخرین همگام‌سازی: {when}", en: "Last synced: {when}" },
									{
										when: account.profileSyncedAt
											? formatDateTime(account.profileSyncedAt, lang, timeZone)
											: t("common.never"),
									},
								)}
							</Typography>
						</Box>
					</Stack>
				</CardBody>
			</Card>

			<LoginStatusCard
				accountId={account.id}
				status={account.status}
				lastLoginAt={account.lastLoginAt}
				lastError={account.lastError}
				activeJobStatus={activeLoginJob?.status ?? null}
				activeJobProgress={activeLoginJob?.progress ?? 0}
			/>

			{awaitingJob ? (
				<VerificationCodeForm
					accountId={account.id}
					jobId={awaitingJob.id}
					username={account.username}
				/>
			) : null}

			{securityJob && !autoVerifyActive ? (
				<SecurityCheckCard
					accountId={account.id}
					jobId={securityJob.id}
					username={account.username}
					message={securityJob.error ?? null}
				/>
			) : null}

			<Card>
				<CardHeader
					title={t({ fa: "آخرین رویدادها", en: "Latest activity" })}
					description={t({
						fa: "پیام‌های زنده‌ای که ورکر هنگام ورود و اجرا می‌فرستد.",
						en: "Live messages the worker sends during login and runs.",
					})}
				/>
				<CardBody>
					{activity.length === 0 ? (
						<Typography variant="body2" color="text.secondary">
							{t({
								fa: "هنوز رویدادی ثبت نشده است.",
								en: "No activity yet.",
							})}
						</Typography>
					) : (
						<Stack spacing={1.25}>
							{activity.map((entry) => (
								<Stack
									key={entry.id}
									direction="row"
									spacing={1.5}
									sx={{ alignItems: "flex-start" }}
								>
									<Badge variant={entry.action}>
										{t(actionText(entry.action))}
									</Badge>
									<Box sx={{ flex: 1, minWidth: 0 }}>
										<Typography
											variant="body2"
											sx={{ wordBreak: "break-word" }}
										>
											{entry.message ?? entry.target ?? "—"}
										</Typography>
										<Typography variant="caption" color="text.secondary">
											{formatDateTime(entry.createdAt, lang, timeZone)}
										</Typography>
									</Box>
								</Stack>
							))}
						</Stack>
					)}
				</CardBody>
			</Card>

			<StatGrid>
				<StatCard
					label={t({ fa: "وضعیت", en: "Status" })}
					value={
						<Badge variant={account.status}>
							{t(statusText(account.status))}
						</Badge>
					}
					icon="🔐"
				/>
				<StatCard
					label={t({ fa: "دنبال‌کننده‌ها", en: "Followers" })}
					value={formatNumber(account.followers)}
					icon="❤️"
					tone="amber"
				/>
				<StatCard
					label={t({ fa: "دنبال‌شده", en: "Following" })}
					value={formatNumber(account.following)}
					icon="➡️"
				/>
				<StatCard
					label={t({ fa: "پست‌ها", en: "Posts" })}
					value={formatNumber(account.posts)}
					icon="🖼️"
				/>
			</StatGrid>

			<Grid columns={2}>
				<Card>
					<CardHeader
						title={t({ fa: "جزئیات کامل حساب", en: "Full account details" })}
						description={t({
							fa: "همه اطلاعات ذخیره‌شده برای این حساب.",
							en: "Everything stored for this account.",
						})}
					/>
					<CardBody>
						<DetailRow
							label={t({ fa: "نام کاربری", en: "Username" })}
							value={`@${account.username}`}
							mono
						/>
						<DetailRow
							label={t({ fa: "شناسه حساب", en: "Account ID" })}
							value={account.id}
							mono
						/>
						<DetailRow
							label={t({ fa: "وضعیت", en: "Status" })}
							value={
								<Badge variant={account.status}>
									{t(statusText(account.status))}
								</Badge>
							}
						/>
						<DetailRow
							label={t({ fa: "خودکارسازی رشد", en: "Growth automation" })}
							value={
								<Badge variant={account.growthEnabled ? "active" : "paused"}>
									{account.growthEnabled
										? t("common.enabled")
										: t("common.disabled")}
								</Badge>
							}
						/>
						<DetailRow
							label={t({ fa: "دنبال‌کننده‌ها", en: "Followers" })}
							value={formatNumber(account.followers)}
						/>
						<DetailRow
							label={t({ fa: "دنبال‌شده", en: "Following" })}
							value={formatNumber(account.following)}
						/>
						<DetailRow
							label={t({ fa: "پست‌ها", en: "Posts" })}
							value={formatNumber(account.posts)}
						/>
						<DetailRow
							label={t({ fa: "آخرین ورود", en: "Last login" })}
							value={
								account.lastLoginAt
									? formatDateTime(account.lastLoginAt, lang, timeZone)
									: t("common.never")
							}
						/>
						<DetailRow
							label={t({ fa: "آخرین اجرا", en: "Last run" })}
							value={
								account.lastRunAt
									? formatDateTime(account.lastRunAt, lang, timeZone)
									: t("common.never")
							}
						/>
						<DetailRow
							label={t({ fa: "تاریخ ایجاد", en: "Created" })}
							value={formatDateTime(account.createdAt, lang, timeZone)}
						/>
						<DetailRow
							label={t({ fa: "آخرین به‌روزرسانی", en: "Updated" })}
							value={formatDateTime(account.updatedAt, lang, timeZone)}
						/>
						<DetailRow
							label={t({
								fa: "آخرین همگام‌سازی پیج",
								en: "Profile synced",
							})}
							value={
								account.profileSyncedAt
									? formatDateTime(account.profileSyncedAt, lang, timeZone)
									: t("common.never")
							}
						/>
						<DetailRow
							label={t({ fa: "پروکسی", en: "Proxy" })}
							value={account.proxyUrl ?? t("common.never")}
							mono
						/>
						{account.lastError ? (
							<Box
								sx={(theme) => ({
									mt: 1.5,
									p: 1.5,
									borderRadius: 2,
									bgcolor:
										theme.palette.mode === "dark"
											? "rgba(248, 113, 113, 0.12)"
											: "#fef2f2",
									color: theme.palette.mode === "dark" ? "#fca5a5" : "#991b1b",
								})}
							>
								<Typography variant="caption" sx={{ fontWeight: 700 }}>
									{t({ fa: "آخرین خطا", en: "Last error" })}
								</Typography>
								<Typography
									variant="body2"
									component="pre"
									sx={{
										mt: 0.5,
										whiteSpace: "pre-wrap",
										wordBreak: "break-word",
										fontFamily: "monospace",
										fontSize: 12.5,
									}}
								>
									{account.lastError}
								</Typography>
							</Box>
						) : null}
						<Stack direction="row" spacing={1} sx={{ mt: 2, flexWrap: "wrap" }}>
							<Button
								variant="outline"
								size="sm"
								onClick={() =>
									router.navigate({
										to: "/settings",
										search: { account: account.id },
									})
								}
							>
								{t("nav.settings")}
							</Button>
							<Button
								variant="outline"
								size="sm"
								onClick={() =>
									router.navigate({
										to: "/targets",
										search: { account: account.id },
									})
								}
							>
								{t("nav.targets")}
							</Button>
							<Button
								variant="ghost"
								size="sm"
								onClick={() =>
									router.navigate({
										to: "/analytics",
										search: { account: account.id },
									})
								}
							>
								{t("nav.analytics")}
							</Button>
							<Button
								variant="ghost"
								size="sm"
								onClick={() =>
									router.navigate({
										to: "/logs",
										search: { account: account.id },
									})
								}
							>
								{t("nav.logs")}
							</Button>
						</Stack>
					</CardBody>
				</Card>

				<Stack spacing={3}>
					<Card>
						<CardHeader
							title={t({ fa: "به‌روزرسانی رمز عبور", en: "Update password" })}
							description={t({
								fa: "رمز عبور ذخیره‌شده اینستاگرام را جایگزین کنید.",
								en: "Replace the stored Instagram password.",
							})}
						/>
						<CardBody>
							<form onSubmit={handlePassword}>
								<Stack
									direction={{ xs: "column", sm: "row" }}
									spacing={2}
									sx={{ alignItems: { sm: "flex-end" } }}
								>
									<Box sx={{ flex: 1 }}>
										<Field
											label={t({ fa: "رمز عبور جدید", en: "New password" })}
										>
											<Input
												type="password"
												required
												dir="ltr"
												value={password}
												onChange={(event) => setPassword(event.target.value)}
												placeholder="••••••••"
											/>
										</Field>
									</Box>
									<Button type="submit" loading={pending}>
										{t("common.save")}
									</Button>
								</Stack>
							</form>
						</CardBody>
					</Card>

					<Card>
						<CardHeader
							title={t({ fa: "پروکسی", en: "Proxy" })}
							description={t({
								fa: "درخواست‌ها را از طریق یک پروکسی ارسال کنید.",
								en: "Route requests through a proxy.",
							})}
						/>
						<CardBody>
							<form onSubmit={handleProxy}>
								<Stack
									direction={{ xs: "column", sm: "row" }}
									spacing={2}
									sx={{ alignItems: { sm: "flex-end" } }}
								>
									<Box sx={{ flex: 1 }}>
										<Field label={t({ fa: "آدرس پروکسی", en: "Proxy URL" })}>
											<Input
												dir="ltr"
												value={proxy}
												onChange={(event) => setProxy(event.target.value)}
												placeholder="socks5://user:pass@host:1080"
											/>
										</Field>
									</Box>
									<Button type="submit" variant="outline" loading={pending}>
										{t("common.save")}
									</Button>
								</Stack>
							</form>
						</CardBody>
					</Card>

					<Card>
						<CardHeader title={t({ fa: "منطقه خطر", en: "Danger zone" })} />
						<CardBody>
							<Stack spacing={2}>
								<Typography variant="body2" color="text.secondary">
									{t({
										fa: "حذف حساب، تنظیمات، اهداف، کارها و گزارش‌های آن را پاک می‌کند.",
										en: "Deleting the account removes its settings, targets, jobs and logs.",
									})}
								</Typography>
								<Box>
									<Button
										variant="danger"
										onClick={handleDelete}
										loading={pending}
									>
										{t({ fa: "حذف حساب", en: "Delete account" })}
									</Button>
								</Box>
							</Stack>
						</CardBody>
					</Card>
				</Stack>
			</Grid>

			<RecentJobsCard
				accountId={account.id}
				initial={jobsPage}
				onCancel={handleCancelJob}
				cancelingJobId={cancelingJobId}
				mutationPending={pending}
			/>
		</PageStack>
	);
}
