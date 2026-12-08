import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { type SeriesDef, TrendChart } from "@/components/charts";
import { InlineLoader } from "@/components/loading";
import { RunJobButton } from "@/components/run-job-button";
import {
	Alert,
	Badge,
	Button,
	Card,
	CardBody,
	CardHeader,
	EmptyState,
	PageHeader,
	PageStack,
	StatCard,
	StatGrid,
} from "@/components/ui";
import { getDashboardFn } from "@/functions/analytics.functions";
import { actionText, jobTypeText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useNow } from "@/lib/now-react";
import { useTimeZone } from "@/lib/timezone-react";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/dashboard")({
	validateSearch: (search: Record<string, unknown>): { logPage?: number } => ({
		logPage:
			typeof search.logPage === "number" &&
			Number.isFinite(search.logPage) &&
			search.logPage > 0
				? Math.floor(search.logPage)
				: undefined,
	}),
	loaderDeps: ({ search }) => ({ logPage: search.logPage ?? 1 }),
	loader: ({ deps }) =>
		getDashboardFn({
			data: { logPage: deps.logPage, logPageSize: 10 },
		}),
	component: DashboardPage,
});

const ACTION_VARIANT: Record<string, string> = {
	like: "like",
	follow: "follow",
	unfollow: "unfollow",
	comment: "comment",
	story: "story",
	dm: "info",
	login: "login",
	info: "info",
	warning: "warning",
	error: "error",
};

function DashboardPage() {
	const data = Route.useLoaderData();
	const router = useRouter();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const now = useNow();
	const points = data.series.map((day) => ({
		label: day.day.slice(5),
		likes: day.likes,
		follows: day.follows,
		comments: day.comments,
		dms: day.dms,
	}));
	const growthAccounts = data.accounts.filter(
		(account) => account.growthEnabled,
	).length;
	// `growthEnabled` is the master switch; a paused account never runs even if
	// that switch is still on. Show the effective state so "Growth on" cannot
	// appear next to a paused account.
	const growthBadge = (account: (typeof data.accounts)[number]) => {
		const paused = account.status === "paused";
		const on = account.growthEnabled && !paused;
		return {
			variant: on ? "active" : "paused",
			label: paused
				? t({ fa: "رشد متوقف", en: "Growth paused" })
				: on
					? t({ fa: "رشد فعال", en: "Growth on" })
					: t({ fa: "رشد غیرفعال", en: "Growth off" }),
		};
	};
	const hasActiveJobs = data.activeJobs.length > 0;
	const totalLogPages = Math.max(
		1,
		Math.ceil(data.recentLogsTotal / data.recentLogsPageSize),
	);

	// Keep the dashboard live: worker progress, activity and follower counts
	// change while the page is open. Poll faster while a job is active and use
	// a gentle interval otherwise, so scheduled runs still show up without
	// pressing "Run growth" first.
	useEffect(() => {
		const refresh = () => {
			if (document.visibilityState === "visible") void router.invalidate();
		};
		const timer = window.setInterval(refresh, hasActiveJobs ? 3000 : 15000);
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [hasActiveJobs, router]);

	const goToLogPage = (page: number) => {
		void router.navigate({
			to: "/dashboard",
			search: { logPage: Math.min(Math.max(page, 1), totalLogPages) },
		});
	};

	const series: SeriesDef[] = [
		{ key: "likes", label: t({ fa: "پسندها", en: "Likes" }), color: "#ec4899" },
		{
			key: "follows",
			label: t({ fa: "دنبال‌کردن‌ها", en: "Follows" }),
			color: "#4f46e5",
		},
		{
			key: "comments",
			label: t({ fa: "نظرها", en: "Comments" }),
			color: "#0ea5e9",
		},
		{
			key: "dms",
			label: t({ fa: "پیام‌های مستقیم", en: "Direct messages" }),
			color: "#14b8a6",
		},
	];

	return (
		<PageStack>
			<PageHeader
				title={t("nav.dashboard")}
				description={t({
					fa: "رشد، فعالیت و وضعیت حساب‌ها در یک نگاه.",
					en: "Growth, activity and account status at a glance.",
				})}
				action={
					<Button onClick={() => router.navigate({ to: "/accounts" })}>
						{t({ fa: "افزودن حساب", en: "Add account" })}
					</Button>
				}
			/>

			{data.verification ? (
				<Alert tone="info">
					<Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
						<CircularProgress size={18} thickness={5} />
						<Box>
							<Typography variant="body2" sx={{ fontWeight: 600 }}>
								{t(
									{
										fa: "تأیید اینستاگرام برای @{username} در جریان است",
										en: "Instagram verification in progress for @{username}",
									},
									{ username: data.verification.username ?? "…" },
								)}
							</Typography>
							<Typography variant="caption" color="text.secondary">
								{t({
									fa: "پنجره فایرفاکس روی دستگاه ورکر باز است. بررسی را همان‌جا کامل کنید؛ ورکر خودکار ادامه می‌دهد.",
									en: "A Firefox window is open on the worker machine. Complete the check there; the worker continues automatically.",
								})}
							</Typography>
						</Box>
					</Stack>
				</Alert>
			) : null}

			<StatGrid>
				<StatCard
					label={t("nav.accounts")}
					value={data.accounts.length}
					hint={t(
						{ fa: "{count} با رشد فعال", en: "{count} with growth on" },
						{ count: growthAccounts },
					)}
					icon="👤"
					tone="indigo"
				/>
				<StatCard
					label={t({ fa: "تعاملات امروز", en: "Interactions today" })}
					value={formatNumber(data.totals.today.interactions)}
					hint={t(
						{ fa: "{count} خطا", en: "{count} errors" },
						{ count: formatNumber(data.totals.today.errors) },
					)}
					icon="⚡"
					tone="emerald"
				/>
				<StatCard
					label={t({ fa: "تعاملات (۷ روز)", en: "Interactions (7 days)" })}
					value={formatNumber(data.totals.last7.interactions)}
					hint={t(
						{ fa: "{count} در ۳۰ روز", en: "{count} in 30 days" },
						{ count: formatNumber(data.totals.last30.interactions) },
					)}
					icon="📈"
				/>
				<StatCard
					label={t({ fa: "دنبال‌کننده‌ها", en: "Followers" })}
					value={formatNumber(data.followerTotal)}
					hint={t(
						{ fa: "{count} دنبال‌شده", en: "{count} following" },
						{ count: formatNumber(data.followingTotal) },
					)}
					icon="❤️"
					tone="amber"
				/>
			</StatGrid>

			<Box
				sx={{
					display: "grid",
					gap: 3,
					gridTemplateColumns: { xs: "1fr", lg: "repeat(3, minmax(0, 1fr))" },
				}}
			>
				<Card sx={{ gridColumn: { lg: "span 2" } }}>
					<CardHeader
						title={t({
							fa: "تعاملات — ۱۴ روز اخیر",
							en: "Interactions — last 14 days",
						})}
						description={t({
							fa: "پسندها، دنبال‌کردن‌ها، نظرها و پیام‌های مستقیمی که ورکرها انجام داده‌اند.",
							en: "Likes, follows, comments and direct messages performed by the workers.",
						})}
					/>
					<CardBody>
						{data.series.every(
							(day) => day.likes + day.follows + day.comments + day.dms === 0,
						) ? (
							<EmptyState
								title={t({ fa: "هنوز فعالیتی نیست", en: "No activity yet" })}
								description={t({
									fa: "وقتی ورکر یک کار رشد را اجرا کند، اعداد روزانه اینجا نمایش داده می‌شود.",
									en: "Once a worker runs a growth job, the daily numbers will appear here.",
								})}
							/>
						) : (
							<TrendChart data={points} series={series} />
						)}
					</CardBody>
				</Card>

				<Stack spacing={3}>
					<Card>
						<CardHeader title={t({ fa: "کارهای فعال", en: "Active jobs" })} />
						<CardBody>
							{data.activeJobs.length === 0 ? (
								<Typography variant="body2" color="text.secondary">
									{t({
										fa: "کاری در صف یا در حال اجرا نیست.",
										en: "No queued or running jobs.",
									})}
								</Typography>
							) : (
								<Stack spacing={1.75}>
									{data.activeJobs.slice(0, 5).map((job) => (
										<Stack
											key={job.id}
											direction="row"
											spacing={1.5}
											sx={{
												alignItems: "center",
												justifyContent: "space-between",
											}}
										>
											<Box sx={{ minWidth: 0 }}>
												<Typography
													variant="body2"
													noWrap
													sx={{ fontWeight: 600 }}
												>
													{t(jobTypeText(job.type))}
												</Typography>
												<Typography variant="caption" color="text.secondary">
													{relativeTime(job.createdAt, lang, now)}
												</Typography>
											</Box>
											<Stack
												direction="row"
												spacing={1}
												sx={{ alignItems: "center", flexShrink: 0 }}
											>
												{job.status === "running" ? (
													<InlineLoader label="" />
												) : null}
												<Badge variant={job.status}>
													{t(statusText(job.status))}
												</Badge>
											</Stack>
										</Stack>
									))}
								</Stack>
							)}
						</CardBody>
					</Card>

					<Card>
						<CardHeader
							title={t("nav.accounts")}
							description={t({
								fa: "وضعیت خودکارسازی رشد و آخرین اجرا برای هر حساب.",
								en: "Growth automation state and the last run for each account.",
							})}
						/>
						<CardBody>
							{data.accounts.length === 0 ? (
								<Typography variant="body2" color="text.secondary">
									{t({
										fa: "هنوز حسابی متصل نشده است.",
										en: "No accounts connected yet.",
									})}
								</Typography>
							) : (
								<Stack spacing={1}>
									{data.accounts.slice(0, 5).map((account) => (
										<Link
											key={account.id}
											to="/accounts/$accountId"
											params={{ accountId: account.id }}
											style={{ textDecoration: "none" }}
										>
											<Stack
												direction="row"
												spacing={1.5}
												sx={{
													alignItems: "center",
													justifyContent: "space-between",
													borderRadius: 2,
													p: 1,
													"&:hover": { bgcolor: "action.hover" },
												}}
											>
												<Box sx={{ minWidth: 0 }}>
													<Typography
														variant="body2"
														noWrap
														dir="ltr"
														sx={{ fontWeight: 600, color: "text.primary" }}
													>
														@{account.username}
													</Typography>
													<Typography variant="caption" color="text.secondary">
														{t(
															{
																fa: "{count} دنبال‌کننده",
																en: "{count} followers",
															},
															{ count: formatNumber(account.followers) },
														)}
													</Typography>
													<Typography
														variant="caption"
														color="text.secondary"
														component="div"
													>
														{account.lastRunAt
															? t(
																	{
																		fa: "آخرین اجرا: {when}",
																		en: "Last run: {when}",
																	},
																	{
																		when: relativeTime(
																			account.lastRunAt,
																			lang,
																			now,
																		),
																	},
																)
															: t({
																	fa: "هنوز اجرا نشده",
																	en: "Not run yet",
																})}
													</Typography>
												</Box>
												<Badge variant={growthBadge(account).variant}>
													{growthBadge(account).label}
												</Badge>
											</Stack>
										</Link>
									))}
								</Stack>
							)}
						</CardBody>
					</Card>
				</Stack>
			</Box>

			<Card>
				<CardHeader
					title={t({
						fa: "اطلاعات پیج اینستاگرام",
						en: "Instagram page information",
					})}
					description={t({
						fa: "نام، بیو، تصویر و آمار پیج هر حساب، همراه با آخرین ورود.",
						en: "Name, bio, avatar and stats for each account, plus the last login.",
					})}
				/>
				<CardBody>
					{data.accounts.length === 0 ? (
						<Typography variant="body2" color="text.secondary">
							{t({
								fa: "هنوز حسابی متصل نشده است.",
								en: "No accounts connected yet.",
							})}
						</Typography>
					) : (
						<Box
							sx={{
								display: "grid",
								gridTemplateColumns: {
									xs: "1fr",
									md: "repeat(2, minmax(0, 1fr))",
								},
								gap: 2,
							}}
						>
							{data.accounts.slice(0, 4).map((account) => (
								<Stack
									key={account.id}
									direction="row"
									spacing={2}
									sx={{
										alignItems: "flex-start",
										p: 1.5,
										border: 1,
										borderColor: "divider",
										borderRadius: 2,
										minWidth: 0,
									}}
								>
									<Avatar
										src={account.profilePicUrl ?? undefined}
										alt={account.fullName ?? account.username}
										sx={{ width: 56, height: 56, flexShrink: 0 }}
									>
										{account.username.slice(0, 1).toUpperCase()}
									</Avatar>
									<Box sx={{ minWidth: 0, flex: 1 }}>
										<Stack
											direction="row"
											spacing={1}
											sx={{
												alignItems: "center",
												justifyContent: "space-between",
											}}
										>
											<Box sx={{ minWidth: 0 }}>
												<Typography
													variant="subtitle2"
													noWrap
													sx={{ fontWeight: 700 }}
												>
													{account.fullName ?? (
														<span dir="ltr">@{account.username}</span>
													)}
												</Typography>
												<Typography
													variant="caption"
													color="text.secondary"
													dir="ltr"
													component="div"
												>
													@{account.username}
												</Typography>
											</Box>
											<Badge variant={growthBadge(account).variant}>
												{growthBadge(account).label}
											</Badge>
										</Stack>
										{account.bio ? (
											<Typography
												variant="body2"
												color="text.secondary"
												sx={{
													mt: 0.75,
													whiteSpace: "pre-line",
													display: "-webkit-box",
													WebkitLineClamp: 3,
													WebkitBoxOrient: "vertical",
													overflow: "hidden",
												}}
											>
												{account.bio}
											</Typography>
										) : null}
										<Stack
											direction="row"
											spacing={2}
											sx={{ mt: 1, flexWrap: "wrap" }}
										>
											<Typography variant="caption" color="text.secondary">
												{t(
													{
														fa: "{count} دنبال‌کننده",
														en: "{count} followers",
													},
													{ count: formatNumber(account.followers) },
												)}
											</Typography>
											<Typography variant="caption" color="text.secondary">
												{t(
													{
														fa: "{count} دنبال‌شده",
														en: "{count} following",
													},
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
											{account.lastLoginAt
												? t(
														{
															fa: "آخرین ورود: {when}",
															en: "Last login: {when}",
														},
														{
															when: relativeTime(
																account.lastLoginAt,
																lang,
																now,
															),
														},
													)
												: t({
														fa: "هنوز وارد نشده",
														en: "Not signed in yet",
													})}
										</Typography>
										<Typography
											variant="caption"
											color="text.secondary"
											sx={{ display: "block" }}
										>
											{account.lastRunAt
												? t(
														{
															fa: "آخرین اجرای رشد: {when}",
															en: "Last growth run: {when}",
														},
														{
															when: relativeTime(account.lastRunAt, lang, now),
														},
													)
												: t({
														fa: "هنوز رشد اجرا نشده",
														en: "No growth run yet",
													})}
										</Typography>
										<Stack
											direction="row"
											spacing={1}
											sx={{
												mt: 0.5,
												alignItems: "center",
												justifyContent: "space-between",
												flexWrap: "wrap",
												gap: 0.5,
											}}
										>
											<Typography variant="caption" color="text.secondary">
												{account.profileSyncedAt
													? t(
															{
																fa: "آخرین همگام‌سازی پیج: {when}",
																en: "Page synced: {when}",
															},
															{
																when: relativeTime(
																	account.profileSyncedAt,
																	lang,
																	now,
																),
															},
														)
													: t({
															fa: "اطلاعات پیج هنوز از اینستاگرام خوانده نشده",
															en: "Page information has not been read from Instagram yet",
														})}
											</Typography>
											<RunJobButton
												accountId={account.id}
												type="account_sync"
												variant="ghost"
												size="sm"
												label={t({ fa: "همگام‌سازی", en: "Sync" })}
											/>
										</Stack>
									</Box>
								</Stack>
							))}
						</Box>
					)}
				</CardBody>
			</Card>

			<Card>
				<CardHeader
					title={t({ fa: "فعالیت اخیر", en: "Recent activity" })}
					action={
						<Button
							size="sm"
							variant="ghost"
							onClick={() => router.navigate({ to: "/logs" })}
						>
							{t("common.viewAll")}
						</Button>
					}
				/>
				<CardBody>
					{data.recentLogs.length === 0 ? (
						<EmptyState
							title={t({
								fa: "هنوز چیزی ثبت نشده",
								en: "Nothing logged yet",
							})}
							description={t({
								fa: "اقدامات ورکر همان‌طور که رخ می‌دهند اینجا نمایش داده می‌شوند.",
								en: "Worker actions will stream in here as they happen.",
							})}
						/>
					) : (
						<Stack
							divider={<Box sx={{ borderTop: 1, borderColor: "divider" }} />}
						>
							{data.recentLogs.map((log) => (
								<Stack
									key={log.id}
									direction="row"
									spacing={2}
									sx={{
										alignItems: "center",
										justifyContent: "space-between",
										py: 1.25,
									}}
								>
									<Stack
										direction="row"
										spacing={1.5}
										sx={{ alignItems: "center", minWidth: 0 }}
									>
										<Badge variant={ACTION_VARIANT[log.action] ?? "default"}>
											{t(actionText(log.action))}
										</Badge>
										<Typography variant="body2" noWrap color="text.secondary">
											{log.message ?? log.target ?? "—"}
										</Typography>
									</Stack>
									<Typography
										variant="caption"
										color="text.secondary"
										sx={{ flexShrink: 0 }}
									>
										{formatDateTime(log.createdAt, lang, timeZone)}
									</Typography>
								</Stack>
							))}
						</Stack>
					)}
					{data.recentLogsTotal > data.recentLogsPageSize ? (
						<Stack
							direction="row"
							spacing={1.5}
							sx={{
								alignItems: "center",
								justifyContent: "space-between",
								mt: 2,
								pt: 2,
								borderTop: 1,
								borderColor: "divider",
							}}
						>
							<Button
								size="sm"
								variant="outline"
								disabled={data.recentLogsPage <= 1}
								onClick={() => goToLogPage(data.recentLogsPage - 1)}
							>
								{t({ fa: "قبلی", en: "Previous" })}
							</Button>
							<Typography variant="caption" color="text.secondary">
								{t(
									{
										fa: "صفحه {page} از {total} — {count} رکورد",
										en: "Page {page} of {total} — {count} entries",
									},
									{
										page: data.recentLogsPage,
										total: totalLogPages,
										count: formatNumber(data.recentLogsTotal),
									},
								)}
							</Typography>
							<Button
								size="sm"
								variant="outline"
								disabled={data.recentLogsPage >= totalLogPages}
								onClick={() => goToLogPage(data.recentLogsPage + 1)}
							>
								{t({ fa: "بعدی", en: "Next" })}
							</Button>
						</Stack>
					) : null}
				</CardBody>
			</Card>
		</PageStack>
	);
}
