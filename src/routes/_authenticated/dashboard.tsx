import { createFileRoute, Link } from "@tanstack/react-router";

import { type SeriesDef, TrendChart } from "@/components/charts";
import {
	Badge,
	Card,
	CardBody,
	CardHeader,
	EmptyState,
	PageHeader,
	Spinner,
	StatCard,
} from "@/components/ui";
import { getDashboardFn } from "@/functions/analytics.functions";
import { actionText, jobTypeText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/dashboard")({
	loader: () => getDashboardFn(),
	component: DashboardPage,
});

const ACTION_VARIANT: Record<string, string> = {
	like: "like",
	follow: "follow",
	unfollow: "unfollow",
	comment: "comment",
	story: "story",
	login: "login",
	info: "info",
	warning: "warning",
	error: "error",
};

function DashboardPage() {
	const data = Route.useLoaderData();
	const { t, lang } = useI18n();
	const points = data.series.map((day) => ({
		label: day.day.slice(5),
		likes: day.likes,
		follows: day.follows,
		comments: day.comments,
	}));
	const activeAccounts = data.accounts.filter(
		(account) => account.status === "active",
	).length;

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
	];

	return (
		<div className="space-y-6">
			<PageHeader
				title={t("nav.dashboard")}
				description={t({
					fa: "رشد، فعالیت و وضعیت حساب‌ها در یک نگاه.",
					en: "Growth, activity and account status at a glance.",
				})}
				action={
					<Link
						to="/accounts"
						className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500"
					>
						{t({ fa: "افزودن حساب", en: "Add account" })}
					</Link>
				}
			/>

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label={t("nav.accounts")}
					value={data.accounts.length}
					hint={t(
						{ fa: "{count} فعال", en: "{count} active" },
						{ count: activeAccounts },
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
			</div>

			<div className="grid gap-6 lg:grid-cols-3">
				<Card className="lg:col-span-2">
					<CardHeader
						title={t({
							fa: "تعاملات — ۱۴ روز اخیر",
							en: "Interactions — last 14 days",
						})}
						description={t({
							fa: "پسندها، دنبال‌کردن‌ها و نظرهایی که ورکرها انجام داده‌اند.",
							en: "Likes, follows and comments performed by the workers.",
						})}
					/>
					<CardBody>
						{data.series.every(
							(day) => day.likes + day.follows + day.comments === 0,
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

				<div className="space-y-6">
					<Card>
						<CardHeader title={t({ fa: "کارهای فعال", en: "Active jobs" })} />
						<CardBody className="space-y-3">
							{data.activeJobs.length === 0 ? (
								<p className="text-sm text-zinc-500">
									{t({
										fa: "کاری در صف یا در حال اجرا نیست.",
										en: "No queued or running jobs.",
									})}
								</p>
							) : (
								data.activeJobs.slice(0, 5).map((job) => (
									<div
										key={job.id}
										className="flex items-center justify-between gap-3 text-sm"
									>
										<div className="min-w-0">
											<p className="truncate font-medium text-zinc-800">
												{t(jobTypeText(job.type))}
											</p>
											<p className="text-xs text-zinc-500">
												{relativeTime(job.createdAt, lang)}
											</p>
										</div>
										<div className="flex items-center gap-2">
											{job.status === "running" ? (
												<Spinner className="size-3.5" />
											) : null}
											<Badge variant={job.status}>
												{t(statusText(job.status))}
											</Badge>
										</div>
									</div>
								))
							)}
						</CardBody>
					</Card>

					<Card>
						<CardHeader title={t("nav.accounts")} />
						<CardBody className="space-y-3">
							{data.accounts.length === 0 ? (
								<p className="text-sm text-zinc-500">
									{t({
										fa: "هنوز حسابی متصل نشده است.",
										en: "No accounts connected yet.",
									})}
								</p>
							) : (
								data.accounts.slice(0, 5).map((account) => (
									<Link
										key={account.id}
										to="/accounts/$accountId"
										params={{ accountId: account.id }}
										className="flex items-center justify-between gap-3 rounded-lg px-1 py-1 text-sm hover:bg-zinc-50"
									>
										<span className="min-w-0">
											<span className="block truncate font-medium text-zinc-800">
												@{account.username}
											</span>
											<span className="text-xs text-zinc-500">
												{t(
													{
														fa: "{count} دنبال‌کننده",
														en: "{count} followers",
													},
													{ count: formatNumber(account.followers) },
												)}
											</span>
										</span>
										<Badge variant={account.status}>
											{t(statusText(account.status))}
										</Badge>
									</Link>
								))
							)}
						</CardBody>
					</Card>
				</div>
			</div>

			<Card>
				<CardHeader
					title={t({ fa: "فعالیت اخیر", en: "Recent activity" })}
					action={
						<Link
							to="/logs"
							className="text-xs font-medium text-indigo-600 hover:text-indigo-500"
						>
							{t("common.viewAll")}
						</Link>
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
						<ul className="divide-y divide-zinc-100">
							{data.recentLogs.map((log) => (
								<li
									key={log.id}
									className="flex items-center justify-between gap-4 py-2.5 text-sm"
								>
									<div className="flex min-w-0 items-center gap-3">
										<Badge variant={ACTION_VARIANT[log.action] ?? "default"}>
											{t(actionText(log.action))}
										</Badge>
										<span className="truncate text-zinc-600">
											{log.message ?? log.target ?? "—"}
										</span>
									</div>
									<span className="shrink-0 text-xs text-zinc-400">
										{formatDateTime(log.createdAt, lang)}
									</span>
								</li>
							))}
						</ul>
					)}
				</CardBody>
			</Card>
		</div>
	);
}
