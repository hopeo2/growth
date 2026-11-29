import { createFileRoute } from "@tanstack/react-router";

import {
	Badge,
	Card,
	CardBody,
	CardHeader,
	EmptyState,
	PageHeader,
	StatCard,
} from "@/components/ui";
import { getAdminOverviewFn } from "@/functions/admin.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/")({
	loader: () => getAdminOverviewFn(),
	component: AdminOverviewPage,
});

function AdminOverviewPage() {
	const data = Route.useLoaderData();
	const { t, lang } = useI18n();

	return (
		<div className="space-y-6">
			<PageHeader
				title={t({ fa: "نمای کلی مدیریت", en: "Admin overview" })}
				description={t({
					fa: "سلامت پلتفرم، کاربران و ورکرهای خودکارسازی.",
					en: "Platform health, users and automation workers.",
				})}
			/>

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label={t("nav.users")}
					value={data.userCount}
					hint={t(
						{
							fa: "{active} فعال · {suspended} معلق",
							en: "{active} active · {suspended} suspended",
						},
						{
							active: data.activeUserCount,
							suspended: data.suspendedUserCount,
						},
					)}
					icon="👥"
					tone="indigo"
				/>
				<StatCard
					label={t("nav.accounts")}
					value={data.accountCount}
					hint={t(
						{
							fa: "{active} فعال · {error} در خطا",
							en: "{active} active · {error} in error",
						},
						{ active: data.activeAccountCount, error: data.errorAccountCount },
					)}
					icon="📸"
					tone="emerald"
				/>
				<StatCard
					label={t({ fa: "تعاملات (۳۰ روز)", en: "Interactions (30d)" })}
					value={formatNumber(data.interactions30d)}
					icon="⚡"
				/>
				<StatCard
					label={t({ fa: "کاربران جدید (۷ روز)", en: "New users (7d)" })}
					value={data.newUsers7d}
					hint={t(
						{ fa: "{count} مدیر", en: "{count} admins" },
						{ count: data.adminCount },
					)}
					icon="🆕"
					tone="amber"
				/>
			</div>

			<div className="grid gap-6 lg:grid-cols-2">
				<Card>
					<CardHeader
						title={t({ fa: "کارها بر اساس وضعیت", en: "Jobs by status" })}
					/>
					<CardBody className="flex flex-wrap gap-2">
						{Object.keys(data.jobCounts).length === 0 ? (
							<p className="text-sm text-zinc-500">
								{t({
									fa: "هنوز کاری ثبت نشده است.",
									en: "No jobs recorded yet.",
								})}
							</p>
						) : (
							Object.entries(data.jobCounts).map(([status, value]) => (
								<Badge key={status} variant={status}>
									{t(statusText(status))}: {value}
								</Badge>
							))
						)}
					</CardBody>
				</Card>

				<Card>
					<CardHeader
						title={t({ fa: "ورکرها", en: "Workers" })}
						description={t({
							fa: "ورکرهای خودکارسازی پایتون که ضربان ارسال می‌کنند.",
							en: "Python automation workers reporting heartbeats.",
						})}
					/>
					{data.workers.length === 0 ? (
						<EmptyState
							title={t({ fa: "ورکری آنلاین نیست", en: "No workers online" })}
							description={t({
								fa: "فرآیند ورکر را اجرا کنید تا کارها شروع شوند.",
								en: "Start the worker process to begin executing jobs.",
							})}
						/>
					) : (
						<div className="overflow-x-auto">
							<table className="w-full text-sm">
								<thead>
									<tr className="border-b border-zinc-100 text-start text-xs uppercase text-zinc-400">
										<th className="px-5 py-3 font-medium">
											{t({ fa: "نام", en: "Name" })}
										</th>
										<th className="px-5 py-3 font-medium">
											{t({ fa: "وضعیت", en: "Status" })}
										</th>
										<th className="px-5 py-3 font-medium">
											{t({ fa: "آخرین مشاهده", en: "Last seen" })}
										</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-zinc-100">
									{data.workers.map((worker) => (
										<tr key={worker.id}>
											<td className="px-5 py-3 font-medium text-zinc-800">
												{worker.name}
											</td>
											<td className="px-5 py-3">
												<Badge variant={worker.status}>
													{t(statusText(worker.status))}
												</Badge>
											</td>
											<td className="px-5 py-3 text-zinc-500">
												{relativeTime(worker.lastHeartbeatAt, lang)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</Card>
			</div>

			<Card>
				<CardHeader title={t({ fa: "ثبت‌نام‌های اخیر", en: "Recent signups" })} />
				<div className="overflow-x-auto">
					<table className="w-full text-sm">
						<thead>
							<tr className="border-b border-zinc-100 text-start text-xs uppercase text-zinc-400">
								<th className="px-5 py-3 font-medium">
									{t({ fa: "ایمیل", en: "Email" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "نقش", en: "Role" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "وضعیت", en: "Status" })}
								</th>
								<th className="px-5 py-3 font-medium">
									{t({ fa: "تاریخ عضویت", en: "Joined" })}
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-zinc-100">
							{data.recentUsers.map((user) => (
								<tr key={user.id}>
									<td className="px-5 py-3 text-zinc-800">
										{user.email}
										{user.displayName ? (
											<span className="ms-2 text-xs text-zinc-400">
												{user.displayName}
											</span>
										) : null}
									</td>
									<td className="px-5 py-3">
										<Badge variant={user.role}>
											{t(statusText(user.role))}
										</Badge>
									</td>
									<td className="px-5 py-3">
										<Badge variant={user.status}>
											{t(statusText(user.status))}
										</Badge>
									</td>
									<td className="px-5 py-3 text-zinc-500">
										{formatDateTime(user.createdAt, lang)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</Card>
		</div>
	);
}
