import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute } from "@tanstack/react-router";

import {
	Badge,
	Card,
	CardBody,
	CardHeader,
	DataTable,
	EmptyState,
	PageHeader,
	PageStack,
	StatCard,
	StatGrid,
} from "@/components/ui";
import { getAdminOverviewFn } from "@/functions/admin.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useNow } from "@/lib/now-react";
import { useTimeZone } from "@/lib/timezone-react";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/")({
	loader: () => getAdminOverviewFn(),
	component: AdminOverviewPage,
});

function AdminOverviewPage() {
	const data = Route.useLoaderData();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const now = useNow();

	return (
		<PageStack>
			<PageHeader
				title={t({ fa: "نمای کلی مدیریت", en: "Admin overview" })}
				description={t({
					fa: "سلامت پلتفرم، کاربران و ورکرهای خودکارسازی.",
					en: "Platform health, users and automation workers.",
				})}
			/>

			<StatGrid>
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
			</StatGrid>

			<Box
				sx={{
					display: "grid",
					gap: 3,
					gridTemplateColumns: { xs: "1fr", lg: "repeat(2, minmax(0, 1fr))" },
				}}
			>
				<Card>
					<CardHeader
						title={t({ fa: "کارها بر اساس وضعیت", en: "Jobs by status" })}
					/>
					<CardBody>
						{Object.keys(data.jobCounts).length === 0 ? (
							<Typography variant="body2" color="text.secondary">
								{t({
									fa: "هنوز کاری ثبت نشده است.",
									en: "No jobs recorded yet.",
								})}
							</Typography>
						) : (
							<Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
								{Object.entries(data.jobCounts).map(([status, value]) => (
									<Badge key={status} variant={status}>
										{t(statusText(status))}: {value}
									</Badge>
								))}
							</Stack>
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
					<DataTable
						rows={data.workers}
						getRowKey={(worker) => worker.id}
						empty={
							<EmptyState
								title={t({ fa: "ورکری آنلاین نیست", en: "No workers online" })}
								description={t({
									fa: "فرآیند ورکر را اجرا کنید تا کارها شروع شوند.",
									en: "Start the worker process to begin executing jobs.",
								})}
							/>
						}
						columns={[
							{
								key: "name",
								header: t({ fa: "نام", en: "Name" }),
								render: (worker) => (
									<Typography variant="body2" sx={{ fontWeight: 600 }}>
										{worker.name}
									</Typography>
								),
							},
							{
								key: "status",
								header: t({ fa: "وضعیت", en: "Status" }),
								render: (worker) => (
									<Badge variant={worker.status}>
										{t(statusText(worker.status))}
									</Badge>
								),
							},
							{
								key: "heartbeat",
								header: t({ fa: "آخرین مشاهده", en: "Last seen" }),
								render: (worker) => (
									<Typography variant="body2" color="text.secondary">
										{relativeTime(worker.lastHeartbeatAt, lang, now)}
									</Typography>
								),
							},
						]}
					/>
				</Card>
			</Box>

			<Card>
				<CardHeader title={t({ fa: "ثبت‌نام‌های اخیر", en: "Recent signups" })} />
				<DataTable
					rows={data.recentUsers}
					getRowKey={(user) => user.id}
					columns={[
						{
							key: "email",
							header: t({ fa: "ایمیل", en: "Email" }),
							render: (user) => (
								<Stack spacing={0.25}>
									<Typography variant="body2" sx={{ fontWeight: 600 }}>
										{user.email}
									</Typography>
									{user.displayName ? (
										<Typography variant="caption" color="text.secondary">
											{user.displayName}
										</Typography>
									) : null}
								</Stack>
							),
						},
						{
							key: "role",
							header: t({ fa: "نقش", en: "Role" }),
							render: (user) => (
								<Badge variant={user.role}>{t(statusText(user.role))}</Badge>
							),
						},
						{
							key: "status",
							header: t({ fa: "وضعیت", en: "Status" }),
							render: (user) => (
								<Badge variant={user.status}>
									{t(statusText(user.status))}
								</Badge>
							),
						},
						{
							key: "joined",
							header: t({ fa: "تاریخ عضویت", en: "Joined" }),
							render: (user) => (
								<Typography variant="body2" color="text.secondary">
									{formatDateTime(user.createdAt, lang, timeZone)}
								</Typography>
							),
						},
					]}
				/>
			</Card>
		</PageStack>
	);
}
