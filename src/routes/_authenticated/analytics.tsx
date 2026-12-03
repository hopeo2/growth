import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { AccountPicker } from "@/components/account-picker";
import { BarBreakdown, type SeriesDef, TrendChart } from "@/components/charts";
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
import { getAnalyticsFn } from "@/functions/analytics.functions";
import { actionText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
import { formatDay, formatNumber } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/analytics")({
	validateSearch: (
		search: Record<string, unknown>,
	): { account?: string; days?: number } => ({
		account: typeof search.account === "string" ? search.account : undefined,
		days: typeof search.days === "number" ? search.days : undefined,
	}),
	loaderDeps: ({ search }) => ({ account: search.account, days: search.days }),
	loader: ({ deps }) =>
		getAnalyticsFn({
			data: { accountId: deps.account, days: deps.days },
		}),
	component: AnalyticsPage,
});

const ACTION_COLORS: Record<string, string> = {
	like: "#ec4899",
	follow: "#4f46e5",
	unfollow: "#f59e0b",
	comment: "#0ea5e9",
	story: "#8b5cf6",
	dm: "#14b8a6",
	error: "#ef4444",
};

const RANGE_OPTIONS = [7, 30, 90];

function AnalyticsPage() {
	const data = Route.useLoaderData();
	const navigate = useNavigate();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();

	const series: SeriesDef[] = [
		{ key: "likes", label: t({ fa: "پسندها", en: "Likes" }), color: "#ec4899" },
		{
			key: "follows",
			label: t({ fa: "دنبال‌کردن‌ها", en: "Follows" }),
			color: "#4f46e5",
		},
		{
			key: "unfollows",
			label: t({ fa: "لغو دنبال‌کردن", en: "Unfollows" }),
			color: "#f59e0b",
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

	const points = data.series.map((day) => ({
		label: formatDay(day.day, lang, timeZone),
		likes: day.likes,
		follows: day.follows,
		unfollows: day.unfollows,
		comments: day.comments,
		dms: day.dms,
	}));

	const breakdown = data.breakdown.map((entry) => ({
		label: t(actionText(entry.action)),
		value: entry.total,
		color: ACTION_COLORS[entry.action] ?? "#71717a",
	}));

	return (
		<PageStack>
			<PageHeader
				title={t("nav.analytics")}
				description={t({
					fa: "روند رشد و تفکیک اقدامات در همه حساب‌ها.",
					en: "Growth trends and action breakdown across accounts.",
				})}
				action={
					<Stack
						direction="row"
						spacing={1.5}
						sx={{ alignItems: "center", flexWrap: "wrap" }}
					>
						<ToggleButtonGroup
							size="small"
							exclusive
							value={data.series.length}
							onChange={(_, value: number | null) => {
								if (!value) return;
								navigate({
									to: "/analytics",
									search: { account: data.accountId ?? undefined, days: value },
								});
							}}
							sx={{
								bgcolor: "background.paper",
								"& .MuiToggleButton-root": {
									px: 1.5,
									py: 0.5,
									fontSize: 12,
									fontWeight: 600,
								},
							}}
						>
							{RANGE_OPTIONS.map((days) => (
								<ToggleButton key={days} value={days}>
									{t({ fa: "{count} روز", en: "{count}d" }, { count: days })}
								</ToggleButton>
							))}
						</ToggleButtonGroup>
						<AccountPicker
							accounts={data.accounts}
							value={data.accountId ?? undefined}
							onChange={(account) =>
								navigate({
									to: "/analytics",
									search: { account, days: data.series.length },
								})
							}
						/>
					</Stack>
				}
			/>

			<StatGrid>
				<StatCard
					label={t({ fa: "تعاملات", en: "Interactions" })}
					value={formatNumber(data.totals.interactions)}
					icon="⚡"
					tone="indigo"
				/>
				<StatCard
					label={t({ fa: "پسندها", en: "Likes" })}
					value={formatNumber(data.totals.likes)}
					icon="❤️"
					tone="emerald"
				/>
				<StatCard
					label={t({ fa: "دنبال‌کردن‌ها", en: "Follows" })}
					value={formatNumber(data.totals.follows)}
					icon="➕"
				/>
				<StatCard
					label={t({ fa: "خطاها", en: "Errors" })}
					value={formatNumber(data.totals.errors)}
					icon="⚠️"
					tone="red"
				/>
			</StatGrid>

			<Card>
				<CardHeader
					title={t(
						{
							fa: "تعاملات — {count} روز اخیر",
							en: "Interactions — last {count} days",
						},
						{ count: data.series.length },
					)}
				/>
				<CardBody>
					{data.totals.interactions === 0 ? (
						<EmptyState
							title={t({
								fa: "در این بازه تعاملی نیست",
								en: "No interactions in this range",
							})}
							description={t({
								fa: "خودکارسازی رشد را فعال کنید و یک کار اجرا کنید تا داده‌ها اینجا نمایش داده شوند.",
								en: "Enable growth automation and run a job to see data here.",
							})}
						/>
					) : (
						<TrendChart data={points} series={series} height={280} />
					)}
				</CardBody>
			</Card>

			<Box
				sx={{
					display: "grid",
					gap: 3,
					gridTemplateColumns: { xs: "1fr", lg: "repeat(3, minmax(0, 1fr))" },
				}}
			>
				<Card sx={{ gridColumn: { lg: "span 2" } }}>
					<CardHeader
						title={t({ fa: "تفکیک روزانه", en: "Daily breakdown" })}
					/>
					<DataTable
						rows={[...data.series].reverse()}
						getRowKey={(day) => day.day}
						empty={
							<EmptyState
								title={t({ fa: "چیزی برای نمایش نیست", en: "Nothing to show" })}
							/>
						}
						columns={[
							{
								key: "day",
								header: t({ fa: "روز", en: "Day" }),
								render: (day) => (
									<Typography variant="body2" sx={{ fontWeight: 600 }}>
										{day.day}
									</Typography>
								),
							},
							{
								key: "likes",
								header: t({ fa: "پسندها", en: "Likes" }),
								render: (day) => day.likes,
							},
							{
								key: "follows",
								header: t({ fa: "دنبال‌کردن‌ها", en: "Follows" }),
								render: (day) => day.follows,
							},
							{
								key: "unfollows",
								header: t({ fa: "لغو دنبال‌کردن", en: "Unfollows" }),
								render: (day) => day.unfollows,
							},
							{
								key: "comments",
								header: t({ fa: "نظرها", en: "Comments" }),
								render: (day) => day.comments,
							},
							{
								key: "dms",
								header: t({ fa: "پیام‌های مستقیم", en: "DMs" }),
								render: (day) => day.dms,
							},
							{
								key: "errors",
								header: t({ fa: "خطاها", en: "Errors" }),
								render: (day) => day.errors,
							},
						]}
					/>
				</Card>

				<Stack spacing={3}>
					<Card>
						<CardHeader
							title={t({ fa: "اقدامات بر اساس نوع", en: "Actions by type" })}
						/>
						<CardBody>
							<BarBreakdown data={breakdown} />
						</CardBody>
					</Card>

					{data.targetCounts ? (
						<Card>
							<CardHeader
								title={t({ fa: "اهداف فعال", en: "Active targets" })}
							/>
							<CardBody>
								<Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
									<Badge variant="follow">
										{t(
											{ fa: "{count} هشتگ", en: "{count} hashtags" },
											{ count: data.targetCounts.hashtags },
										)}
									</Badge>
									<Badge variant="comment">
										{t(
											{ fa: "{count} کاربر", en: "{count} users" },
											{ count: data.targetCounts.users },
										)}
									</Badge>
									<Badge variant="story">
										{t(
											{ fa: "{count} مکان", en: "{count} locations" },
											{ count: data.targetCounts.locations },
										)}
									</Badge>
								</Stack>
							</CardBody>
						</Card>
					) : null}
				</Stack>
			</Box>
		</PageStack>
	);
}
