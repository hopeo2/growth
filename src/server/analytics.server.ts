import { and, count, eq, gte, inArray } from "drizzle-orm";
import type { ActivityLog, Job } from "@/db";
import { activityLogs, getDb, jobChallenges } from "@/db";
import { dayInTimeZone } from "@/lib/timezone";
import { requireOwnedAccount } from "./access.server";
import { type AccountSummary, listAccounts } from "./accounts.server";
import { listJobsForUser } from "./jobs.server";
import {
	type ActivityAction,
	countActivityLogs,
	type DailyStatRow,
	listActivityLogs,
	listDailyStats,
} from "./logs.server";
import { resolveActiveTargets } from "./targets.server";

export interface DaySeries {
	day: string;
	likes: number;
	follows: number;
	unfollows: number;
	comments: number;
	stories: number;
	dms: number;
	errors: number;
}

export interface Totals {
	likes: number;
	follows: number;
	unfollows: number;
	comments: number;
	stories: number;
	dms: number;
	errors: number;
	interactions: number;
}

function emptyTotals(): Totals {
	return {
		likes: 0,
		follows: 0,
		unfollows: 0,
		comments: 0,
		stories: 0,
		dms: 0,
		errors: 0,
		interactions: 0,
	};
}

function accumulate(totals: Totals, row: DailyStatRow): Totals {
	totals.likes += row.likes;
	totals.follows += row.follows;
	totals.unfollows += row.unfollows;
	totals.comments += row.comments;
	totals.stories += row.stories;
	totals.dms += row.dms;
	totals.errors += row.errors;
	totals.interactions +=
		row.likes + row.follows + row.comments + row.stories + row.dms;
	return totals;
}

/** Build a zero-filled day series over the last `days` days. */
export function buildSeries(
	rows: Array<DailyStatRow>,
	days: number,
	timeZone = "UTC",
): DaySeries[] {
	const byDay = new Map<string, DaySeries>();
	for (const row of rows) {
		const existing = byDay.get(row.day) ?? {
			day: row.day,
			likes: 0,
			follows: 0,
			unfollows: 0,
			comments: 0,
			stories: 0,
			dms: 0,
			errors: 0,
		};
		existing.likes += row.likes;
		existing.follows += row.follows;
		existing.unfollows += row.unfollows;
		existing.comments += row.comments;
		existing.stories += row.stories;
		existing.dms += row.dms;
		existing.errors += row.errors;
		byDay.set(row.day, existing);
	}

	const series: DaySeries[] = [];
	for (let index = days - 1; index >= 0; index -= 1) {
		const day = dayInTimeZone(
			new Date(Date.now() - index * 24 * 60 * 60 * 1000),
			timeZone,
		);
		series.push(
			byDay.get(day) ?? {
				day,
				likes: 0,
				follows: 0,
				unfollows: 0,
				comments: 0,
				stories: 0,
				dms: 0,
				errors: 0,
			},
		);
	}
	return series;
}

export interface DashboardData {
	accounts: AccountSummary[];
	totals: { today: Totals; last7: Totals; last30: Totals };
	series: DaySeries[];
	recentLogs: ActivityLog[];
	recentLogsTotal: number;
	recentLogsPage: number;
	recentLogsPageSize: number;
	activeJobs: Job[];
	/** A running job whose worker is waiting for a human check right now. */
	verification: {
		jobId: string;
		accountId: string;
		username: string | null;
		reason: string;
		message: string | null;
	} | null;
	followerTotal: number;
	followingTotal: number;
	postTotal: number;
}

export async function getDashboard(
	userId: string,
	options: { logPage?: number; logPageSize?: number } = {},
): Promise<DashboardData> {
	const pageSize = Math.min(Math.max(options.logPageSize ?? 10, 1), 50);
	const requestedPage = Math.max(Math.floor(options.logPage ?? 1), 1);

	const [accounts, daily, recentLogsTotal, jobs] = await Promise.all([
		listAccounts(userId),
		listDailyStats(userId, { days: 30 }),
		countActivityLogs(userId),
		listJobsForUser(userId, 25),
	]);

	// Keep the page in range when entries are deleted between polls.
	const lastPage = Math.max(1, Math.ceil(recentLogsTotal / pageSize));
	const page = Math.min(requestedPage, lastPage);
	const recentLogs = await listActivityLogs(userId, {
		limit: pageSize,
		offset: (page - 1) * pageSize,
	});

	const now = new Date();
	const sevenDaysAgoAt = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
	const todayByAccount = new Map(
		accounts.map((account) => [
			account.id,
			dayInTimeZone(now, account.timezone),
		]),
	);
	const sevenDaysAgoByAccount = new Map(
		accounts.map((account) => [
			account.id,
			dayInTimeZone(sevenDaysAgoAt, account.timezone),
		]),
	);
	const todayTotals = emptyTotals();
	const last7 = emptyTotals();
	const last30 = emptyTotals();

	for (const row of daily) {
		accumulate(last30, row);
		const today = todayByAccount.get(row.accountId) ?? dayInTimeZone(now);
		const sevenDaysAgo =
			sevenDaysAgoByAccount.get(row.accountId) ?? dayInTimeZone(sevenDaysAgoAt);
		if (row.day >= sevenDaysAgo) accumulate(last7, row);
		if (row.day === today) accumulate(todayTotals, row);
	}

	// A job waiting for a verification code or a security check is still
	// active: the dashboard must keep polling quickly so the banner appears
	// promptly instead of after the idle interval.
	const activeJobs = jobs.filter(
		(job) =>
			job.status === "queued" ||
			job.status === "running" ||
			job.status === "awaiting_code" ||
			job.status === "security_check",
	);

	// A running job with a challenge row means the worker is waiting in a
	// visible browser for the user to finish a human check. Surface it on the
	// dashboard so the spinner is not mistaken for a stuck job.
	const runningJobIds = jobs
		.filter((job) => job.status === "running")
		.map((job) => job.id);
	const [challengeRow] =
		runningJobIds.length === 0
			? []
			: await getDb()
					.select({
						jobId: jobChallenges.jobId,
						reason: jobChallenges.reason,
						message: jobChallenges.message,
					})
					.from(jobChallenges)
					.where(inArray(jobChallenges.jobId, runningJobIds))
					.limit(1);
	const challengeJob = challengeRow
		? jobs.find((job) => job.id === challengeRow.jobId)
		: undefined;
	const verification = challengeRow
		? {
				jobId: challengeRow.jobId,
				accountId: challengeJob?.accountId ?? "",
				username:
					accounts.find((account) => account.id === challengeJob?.accountId)
						?.username ?? null,
				reason: challengeRow.reason,
				message: challengeRow.message,
			}
		: null;

	const zones = new Set(accounts.map((account) => account.timezone));
	const seriesTimeZone = zones.size === 1 ? ([...zones][0] ?? "UTC") : "UTC";

	return {
		accounts,
		totals: { today: todayTotals, last7, last30 },
		series: buildSeries(daily, 14, seriesTimeZone),
		recentLogs,
		recentLogsTotal,
		recentLogsPage: page,
		recentLogsPageSize: pageSize,
		activeJobs,
		verification,
		followerTotal: accounts.reduce(
			(sum, account) => sum + account.followers,
			0,
		),
		followingTotal: accounts.reduce(
			(sum, account) => sum + account.following,
			0,
		),
		postTotal: accounts.reduce((sum, account) => sum + account.posts, 0),
	};
}

export interface ActionBreakdown {
	action: ActivityAction;
	total: number;
}

export async function getActionBreakdown(
	userId: string,
	options: { accountId?: string; days?: number } = {},
): Promise<ActionBreakdown[]> {
	const db = getDb();
	const days = Math.min(options.days ?? 30, 365);
	const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

	const filters = [
		eq(activityLogs.userId, userId),
		gte(activityLogs.createdAt, since),
		inArray(activityLogs.action, [
			"like",
			"follow",
			"unfollow",
			"comment",
			"story",
			"dm",
			"error",
		]),
	];
	if (options.accountId)
		filters.push(eq(activityLogs.accountId, options.accountId));

	const rows = await db
		.select({ action: activityLogs.action, total: count() })
		.from(activityLogs)
		.where(and(...filters))
		.groupBy(activityLogs.action);

	return rows.map((row) => ({ action: row.action, total: Number(row.total) }));
}

export interface AnalyticsData {
	series: DaySeries[];
	totals: Totals;
	accounts: AccountSummary[];
	breakdown: ActionBreakdown[];
	accountId: string | null;
	targetCounts: { hashtags: number; users: number; locations: number } | null;
}

export async function getAnalytics(
	userId: string,
	options: { accountId?: string; days?: number } = {},
): Promise<AnalyticsData> {
	const days = Math.min(options.days ?? 30, 365);
	const [daily, accounts, breakdown] = await Promise.all([
		listDailyStats(userId, { accountId: options.accountId, days }),
		listAccounts(userId),
		getActionBreakdown(userId, { accountId: options.accountId, days }),
	]);

	const totals = daily.reduce(accumulate, emptyTotals());

	let targetCounts: AnalyticsData["targetCounts"] = null;
	if (options.accountId) {
		// resolveActiveTargets only takes an account id, so check ownership
		// here instead of trusting the id from the query string.
		await requireOwnedAccount(userId, options.accountId);
		const resolved = await resolveActiveTargets(options.accountId);
		targetCounts = {
			hashtags: resolved.hashtags.length,
			users: resolved.users.length,
			locations: resolved.locations.length,
		};
	}

	const selected = options.accountId
		? accounts.find((account) => account.id === options.accountId)
		: undefined;

	return {
		series: buildSeries(daily, days, selected?.timezone ?? "UTC"),
		totals,
		accounts,
		breakdown,
		accountId: options.accountId ?? null,
		targetCounts,
	};
}
