import { and, asc, count, desc, eq, gte, inArray, lte } from "drizzle-orm";

import {
	getDb,
	growthSettings,
	instagramAccounts,
	type Job,
	type JsonObject,
	jobChallenges,
	jobs,
} from "@/db";
import { serverEnv } from "@/lib/env.server";
import { ensureGrowthSettings } from "./settings.server";
import { resolveActiveTargets } from "./targets.server";

const ROLLING_DAY_MS = 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ */
/* Payload building                                                    */
/* ------------------------------------------------------------------ */

export interface GrowthPayload {
	account: { username: string; proxyUrl: string | null };
	settings: {
		mode: "hashtag_engagement" | "classic";
		likeByTags: boolean;
		followByTags: boolean;
		interactByUsers: boolean;
		unfollowEnabled: boolean;
		watchStories: boolean;
		hashtagTaskEnabled: boolean;
		hashtagUnfollowTaskEnabled: boolean;
		hashtagCommentsTaskEnabled: boolean;
		hashtagStoriesTaskEnabled: boolean;
		likeStories: boolean;
		hashtagRecentPostsTaskEnabled: boolean;
		useBuiltInHashtags: boolean;
		hashtagFollowFollowersTaskEnabled: boolean;
		followFollowersAccounts: number;
		followFollowersPerAccount: number;
		hashtagFollowCommentersTaskEnabled: boolean;
		followCommentersAccounts: number;
		followCommentersPerAccount: number;
		followCommentersPosts: number;
		followCommentersDays: number;
		hashtagDmCommentersTaskEnabled: boolean;
		dmCommentersAccounts: number;
		dmCommentersPerRun: number;
		dmCommentersPosts: number;
		dmCommentersDays: number;
		dmMessageTemplate: string;
		dmsPerDay: number;
		hashtagFollowBackTaskEnabled: boolean;
		followBackAmount: number;
		hashtagEngageUsersTaskEnabled: boolean;
		engageUsersAccounts: number;
		engageUsersPosts: number;
		hashtagFollowByTagsTaskEnabled: boolean;
		followByTagsCandidates: number;
		hashtagDirectCommentsTaskEnabled: boolean;
		directCommentAccounts: number;
		directCommentPostsPerRun: number;
		hashtagReplyFollowersTaskEnabled: boolean;
		replyFollowersAccounts: number;
		replyFollowersPostsPerAccount: number;
		replyFollowersPerRun: number;
		followerReplyTemplate: string;
		postsPerHashtag: number;
		candidatesPerHashtag: number;
		includeTopPosts: boolean;
		unfollowAfterDays: number;
		replyPercentage: number;
		likeCommentsAccounts: number;
		likeCommentsPosts: number;
		likeCommentsPerPost: number;
		storyAccounts: number;
		recentPostAccounts: number;
		recentPostsPerAccount: number;
		maxLikesHourly: number;
		maxCommentsHourly: number;
		maxFollowsHourly: number;
		maxUnfollowsHourly: number;
		maxRunMinutes: number;
		minHoursBetweenRuns: number;
		chunkSize: number;
		chunkPauseMin: number;
		chunkPauseMax: number;
		interactionsPerRun: number;
		runsPerDay: number;
		followPercentage: number;
		commentPercentage: number;
		comments: string[];
		replies: string[];
		blacklistTags: string[];
		ignoreUsers: string[];
		dontIncludeUsers: string[];
		interactUsers: string[];
		minFollowers: number | null;
		maxFollowers: number | null;
		minFollowing: number | null;
		maxFollowing: number | null;
		maxFollowDifference: number | null;
		maxPostAgeDays: number | null;
		skipPrivateAccounts: boolean;
		actionDelayMinSec: number;
		actionDelayMaxSec: number;
		likesPerDay: number;
		followsPerDay: number;
		unfollowsPerDay: number;
		commentsPerDay: number;
		storiesPerDay: number;
	};
	targets: { hashtags: string[]; users: string[]; locations: string[] };
}

export async function buildGrowthPayload(
	accountId: string,
): Promise<GrowthPayload | null> {
	const db = getDb();
	const accountRows = await db
		.select({
			username: instagramAccounts.username,
			proxyUrl: instagramAccounts.proxyUrl,
		})
		.from(instagramAccounts)
		.where(eq(instagramAccounts.id, accountId))
		.limit(1);
	const account = accountRows[0];
	if (!account) return null;

	const settings = await ensureGrowthSettings(accountId);
	const resolved = await resolveActiveTargets(accountId);

	return {
		account: { username: account.username, proxyUrl: account.proxyUrl },
		settings: {
			mode: settings.mode,
			likeByTags: settings.likeByTags,
			followByTags: settings.followByTags,
			interactByUsers: settings.interactByUsers,
			unfollowEnabled: settings.unfollowEnabled,
			watchStories: settings.watchStories,
			hashtagTaskEnabled: settings.hashtagTaskEnabled,
			hashtagUnfollowTaskEnabled: settings.hashtagUnfollowTaskEnabled,
			hashtagCommentsTaskEnabled: settings.hashtagCommentsTaskEnabled,
			hashtagStoriesTaskEnabled: settings.hashtagStoriesTaskEnabled,
			likeStories: settings.likeStories,
			hashtagRecentPostsTaskEnabled: settings.hashtagRecentPostsTaskEnabled,
			useBuiltInHashtags: settings.useBuiltInHashtags,
			hashtagFollowFollowersTaskEnabled:
				settings.hashtagFollowFollowersTaskEnabled,
			followFollowersAccounts: settings.followFollowersAccounts,
			followFollowersPerAccount: settings.followFollowersPerAccount,
			hashtagFollowCommentersTaskEnabled:
				settings.hashtagFollowCommentersTaskEnabled,
			followCommentersAccounts: settings.followCommentersAccounts,
			followCommentersPerAccount: settings.followCommentersPerAccount,
			followCommentersPosts: settings.followCommentersPosts,
			followCommentersDays: settings.followCommentersDays,
			hashtagDmCommentersTaskEnabled: settings.hashtagDmCommentersTaskEnabled,
			dmCommentersAccounts: settings.dmCommentersAccounts,
			dmCommentersPerRun: settings.dmCommentersPerRun,
			dmCommentersPosts: settings.dmCommentersPosts,
			dmCommentersDays: settings.dmCommentersDays,
			dmMessageTemplate: settings.dmMessageTemplate,
			dmsPerDay: settings.dmsPerDay,
			hashtagFollowBackTaskEnabled: settings.hashtagFollowBackTaskEnabled,
			followBackAmount: settings.followBackAmount,
			hashtagEngageUsersTaskEnabled: settings.hashtagEngageUsersTaskEnabled,
			engageUsersAccounts: settings.engageUsersAccounts,
			engageUsersPosts: settings.engageUsersPosts,
			hashtagFollowByTagsTaskEnabled: settings.hashtagFollowByTagsTaskEnabled,
			followByTagsCandidates: settings.followByTagsCandidates,
			hashtagDirectCommentsTaskEnabled:
				settings.hashtagDirectCommentsTaskEnabled,
			directCommentAccounts: settings.directCommentAccounts,
			directCommentPostsPerRun: settings.directCommentPostsPerRun,
			hashtagReplyFollowersTaskEnabled:
				settings.hashtagReplyFollowersTaskEnabled,
			replyFollowersAccounts: settings.replyFollowersAccounts,
			replyFollowersPostsPerAccount: settings.replyFollowersPostsPerAccount,
			replyFollowersPerRun: settings.replyFollowersPerRun,
			followerReplyTemplate: settings.followerReplyTemplate,
			postsPerHashtag: settings.postsPerHashtag,
			candidatesPerHashtag: settings.candidatesPerHashtag,
			includeTopPosts: settings.includeTopPosts,
			unfollowAfterDays: settings.unfollowAfterDays,
			replyPercentage: settings.replyPercentage,
			likeCommentsAccounts: settings.likeCommentsAccounts,
			likeCommentsPosts: settings.likeCommentsPosts,
			likeCommentsPerPost: settings.likeCommentsPerPost,
			storyAccounts: settings.storyAccounts,
			recentPostAccounts: settings.recentPostAccounts,
			recentPostsPerAccount: settings.recentPostsPerAccount,
			maxLikesHourly: settings.maxLikesHourly,
			maxCommentsHourly: settings.maxCommentsHourly,
			maxFollowsHourly: settings.maxFollowsHourly,
			maxUnfollowsHourly: settings.maxUnfollowsHourly,
			maxRunMinutes: settings.maxRunMinutes,
			minHoursBetweenRuns: settings.minHoursBetweenRuns,
			chunkSize: settings.chunkSize,
			chunkPauseMin: settings.chunkPauseMin,
			chunkPauseMax: settings.chunkPauseMax,
			interactionsPerRun: settings.interactionsPerRun,
			runsPerDay: settings.runsPerDay,
			followPercentage: settings.followPercentage,
			commentPercentage: settings.commentPercentage,
			comments: settings.comments,
			replies: settings.replies,
			blacklistTags: settings.blacklistTags,
			ignoreUsers: settings.ignoreUsers,
			dontIncludeUsers: settings.dontIncludeUsers,
			interactUsers: settings.interactUsers,
			minFollowers: settings.minFollowers,
			maxFollowers: settings.maxFollowers,
			minFollowing: settings.minFollowing,
			maxFollowing: settings.maxFollowing,
			maxFollowDifference: settings.maxFollowDifference,
			maxPostAgeDays: settings.maxPostAgeDays,
			skipPrivateAccounts: settings.skipPrivateAccounts,
			actionDelayMinSec: settings.actionDelayMinSec,
			actionDelayMaxSec: settings.actionDelayMaxSec,
			likesPerDay: settings.likesPerDay,
			followsPerDay: settings.followsPerDay,
			unfollowsPerDay: settings.unfollowsPerDay,
			commentsPerDay: settings.commentsPerDay,
			storiesPerDay: settings.storiesPerDay,
		},
		targets: resolved,
	};
}

/* ------------------------------------------------------------------ */
/* Enqueue / manage                                                    */
/* ------------------------------------------------------------------ */

export async function enqueueJob(
	userId: string,
	accountId: string,
	type: "growth_run" | "account_sync" | "login_check",
	options: { scheduledFor?: Date; priority?: number } = {},
): Promise<Job> {
	const db = getDb();

	// Never let a job be queued for an account the caller does not own. The
	// worker may act on this account with its stored credentials, so a missing
	// ownership check would let one user automate someone else's account.
	const [owned] = await db
		.select({ id: instagramAccounts.id })
		.from(instagramAccounts)
		.where(
			and(
				eq(instagramAccounts.id, accountId),
				eq(instagramAccounts.userId, userId),
			),
		)
		.limit(1);
	if (!owned) throw new Error("Account not found");

	// Avoid piling up duplicate work for the same account + type.
	const active = await db
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			and(
				eq(jobs.accountId, accountId),
				eq(jobs.type, type),
				inArray(jobs.status, ["queued", "running", "awaiting_code"]),
			),
		)
		.limit(1);
	if (active[0] && type !== "login_check") {
		const existing = await db
			.select()
			.from(jobs)
			.where(eq(jobs.id, active[0].id))
			.limit(1);
		if (existing[0]) return existing[0];
	}

	const payload =
		type === "growth_run"
			? (((await buildGrowthPayload(accountId)) as unknown as JsonObject) ?? {})
			: {};

	const inserted = await db
		.insert(jobs)
		.values({
			userId,
			accountId,
			type,
			payload,
			priority: options.priority ?? 0,
			scheduledFor: options.scheduledFor ?? new Date(),
		})
		.returning();
	return inserted[0];
}

export async function listJobsForUser(
	userId: string,
	limit = 50,
): Promise<Job[]> {
	const db = getDb();
	await expireStaleCodeJobs();
	return db
		.select()
		.from(jobs)
		.where(eq(jobs.userId, userId))
		.orderBy(desc(jobs.createdAt))
		.limit(limit);
}

/** Statuses that still hold the account's worker slot. */
const ACTIVE_JOB_STATUSES = [
	"queued",
	"running",
	"awaiting_code",
	"security_check",
] as const;

export interface AccountJobsPage {
	jobs: Job[];
	total: number;
	page: number;
	pageSize: number;
	/** Every active job for the account, independent of the shown page. */
	activeJobs: Job[];
	/**
	 * A human check the worker is waiting on right now. Present while the
	 * visible browser window is open, before the job is parked.
	 */
	activeChallenge: {
		jobId: string;
		reason: string;
		message: string | null;
	} | null;
}

export async function listJobsForAccount(
	userId: string,
	accountId: string,
	options: { page?: number; pageSize?: number } = {},
): Promise<AccountJobsPage> {
	const db = getDb();
	await expireStaleCodeJobs();
	const pageSize = Math.min(Math.max(options.pageSize ?? 4, 1), 50);
	const requestedPage = Math.max(Math.floor(options.page ?? 1), 1);
	const scope = and(eq(jobs.userId, userId), eq(jobs.accountId, accountId));

	const [countRow] = await db
		.select({ total: count() })
		.from(jobs)
		.where(scope);
	const total = Number(countRow?.total ?? 0);
	// Keep the page in range when old rows are pruned between polls.
	const lastPage = Math.max(1, Math.ceil(total / pageSize));
	const page = Math.min(requestedPage, lastPage);

	const [rows, activeJobs] = await Promise.all([
		db
			.select()
			.from(jobs)
			.where(scope)
			.orderBy(desc(jobs.createdAt), desc(jobs.id))
			.limit(pageSize)
			.offset((page - 1) * pageSize),
		db
			.select()
			.from(jobs)
			.where(and(scope, inArray(jobs.status, [...ACTIVE_JOB_STATUSES])))
			.orderBy(desc(jobs.createdAt), desc(jobs.id))
			.limit(20),
	]);

	// A running job with a challenge row means the worker is waiting for the
	// user to finish the check in the visible browser. Parked jobs use the
	// same table, but the UI shows their full card instead.
	const runningJobIds = activeJobs
		.filter((job) => job.status === "running")
		.map((job) => job.id);
	const challengeRows =
		runningJobIds.length === 0
			? []
			: await db
					.select({
						jobId: jobChallenges.jobId,
						reason: jobChallenges.reason,
						message: jobChallenges.message,
					})
					.from(jobChallenges)
					.where(inArray(jobChallenges.jobId, runningJobIds))
					.limit(1);

	return {
		jobs: rows,
		total,
		page,
		pageSize,
		activeJobs,
		activeChallenge: challengeRows[0] ?? null,
	};
}

export async function cancelJob(userId: string, jobId: string): Promise<void> {
	const db = getDb();
	const canceled = await db
		.update(jobs)
		.set({
			status: "canceled",
			verificationCode: null,
			verificationRequestedAt: null,
			finishedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(jobs.id, jobId),
				eq(jobs.userId, userId),
				inArray(jobs.status, [
					"queued",
					"running",
					"awaiting_code",
					"security_check",
				]),
			),
		)
		.returning({
			id: jobs.id,
			accountId: jobs.accountId,
			type: jobs.type,
			startedAt: jobs.startedAt,
		});

	const accountId = canceled[0]?.accountId;
	if (accountId) {
		// The parked challenge belongs to a job that no longer exists in an
		// active state; do not keep its screenshot around.
		await db.delete(jobChallenges).where(
			inArray(
				jobChallenges.jobId,
				canceled.map((job) => job.id),
			),
		);
		// A canceled growth run is still the last run the account attempted;
		// keep the account page from showing an older successful run. Ignore
		// runs that were canceled while still queued and never started.
		if (
			canceled.some(
				(job) => job.type === "growth_run" && job.startedAt !== null,
			)
		) {
			await db
				.update(instagramAccounts)
				.set({ lastRunAt: new Date(), updatedAt: new Date() })
				.where(eq(instagramAccounts.id, accountId));
		}
		await syncAccountVerificationStatus(accountId);
	}
}

/**
 * Cancel every active job for an account. Used when the account is paused so
 * a growth run stops instead of continuing in the background.
 */
export async function cancelActiveJobsForAccount(
	userId: string,
	accountId: string,
): Promise<number> {
	const db = getDb();
	const canceled = await db
		.update(jobs)
		.set({
			status: "canceled",
			verificationCode: null,
			verificationRequestedAt: null,
			finishedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(jobs.userId, userId),
				eq(jobs.accountId, accountId),
				inArray(jobs.status, [
					"queued",
					"running",
					"awaiting_code",
					"security_check",
				]),
			),
		)
		.returning({ id: jobs.id, type: jobs.type, startedAt: jobs.startedAt });

	if (canceled.length > 0) {
		await db.delete(jobChallenges).where(
			inArray(
				jobChallenges.jobId,
				canceled.map((job) => job.id),
			),
		);
	}

	if (
		canceled.some((job) => job.type === "growth_run" && job.startedAt !== null)
	) {
		await db
			.update(instagramAccounts)
			.set({ lastRunAt: new Date(), updatedAt: new Date() })
			.where(eq(instagramAccounts.id, accountId));
	}

	await syncAccountVerificationStatus(accountId);
	return canceled.length;
}

/**
 * Keep the account's `verification_required` flag in sync with its jobs, so
 * the accounts list does not keep asking for a code nobody is waiting for.
 * Only flips between `active` and `verification_required`; paused/error
 * accounts are left alone.
 */
async function syncAccountVerificationStatus(accountId: string): Promise<void> {
	const db = getDb();
	const pending = await db
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			and(
				eq(jobs.accountId, accountId),
				inArray(jobs.status, ["awaiting_code", "security_check"]),
			),
		)
		.limit(1);

	await db
		.update(instagramAccounts)
		.set({
			status: pending[0] ? "verification_required" : "active",
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(instagramAccounts.id, accountId),
				eq(
					instagramAccounts.status,
					pending[0] ? "active" : "verification_required",
				),
			),
		);
}

const CODE_WINDOW_MS = 15 * 60 * 1000;

/**
 * Fail verification jobs whose code window has elapsed. Without this, a job
 * parked in `awaiting_code` when the worker goes away would keep the account
 * page asking for a code nobody is waiting for, and would block new logins.
 */
export async function expireStaleCodeJobs(
	timeoutMs = CODE_WINDOW_MS,
): Promise<number> {
	const db = getDb();
	const cutoff = new Date(Date.now() - timeoutMs);
	const rows = await db
		.update(jobs)
		.set({
			status: "failed",
			error: "Verification code expired",
			verificationCode: null,
			verificationRequestedAt: null,
			finishedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(jobs.status, "awaiting_code"),
				lte(jobs.verificationRequestedAt, cutoff),
			),
		)
		.returning({ accountId: jobs.accountId });

	const accountIds = [...new Set(rows.map((row) => row.accountId))];
	for (const accountId of accountIds) {
		await syncAccountVerificationStatus(accountId);
	}
	return rows.length;
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                           */
/* ------------------------------------------------------------------ */

const WEEKDAY_INDEX: Record<string, number> = {
	Sun: 0,
	Mon: 1,
	Tue: 2,
	Wed: 3,
	Thu: 4,
	Fri: 5,
	Sat: 6,
};

export function getZonedParts(
	date: Date,
	timeZone: string,
): { hour: number; weekday: number } {
	try {
		const formatter = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hour: "numeric",
			hour12: false,
			weekday: "short",
		});
		const parts = formatter.formatToParts(date);
		const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
		const weekdayLabel = parts.find((part) => part.type === "weekday")?.value;
		return {
			hour: hour === 24 ? 0 : hour,
			weekday: weekdayLabel ? (WEEKDAY_INDEX[weekdayLabel] ?? 0) : 0,
		};
	} catch {
		return { hour: date.getUTCHours(), weekday: date.getUTCDay() };
	}
}

/**
 * Create `growth_run` jobs for every account that is due for another run.
 * Called lazily by the worker claim endpoint, so no external cron is needed.
 */
export async function ensureScheduledJobs(): Promise<number> {
	const db = getDb();
	const candidates = await db
		.select({
			accountId: instagramAccounts.id,
			userId: instagramAccounts.userId,
			settings: growthSettings,
		})
		.from(instagramAccounts)
		.innerJoin(
			growthSettings,
			eq(growthSettings.accountId, instagramAccounts.id),
		)
		.where(
			and(
				eq(instagramAccounts.status, "active"),
				eq(growthSettings.enabled, true),
			),
		);

	const now = new Date();
	let created = 0;

	for (const candidate of candidates) {
		const settings = candidate.settings;
		if (settings.runsPerDay <= 0) continue;

		const { hour, weekday } = getZonedParts(now, settings.timezone);
		if (!settings.daysOfWeek.includes(weekday)) continue;

		const withinHours =
			settings.workingHoursStart <= settings.workingHoursEnd
				? hour >= settings.workingHoursStart && hour < settings.workingHoursEnd
				: hour >= settings.workingHoursStart || hour < settings.workingHoursEnd;
		if (!withinHours) continue;

		const [recent] = await db
			.select({ value: count() })
			.from(jobs)
			.where(
				and(
					eq(jobs.accountId, candidate.accountId),
					eq(jobs.type, "growth_run"),
					gte(jobs.createdAt, new Date(now.getTime() - ROLLING_DAY_MS)),
				),
			);
		if ((recent?.value ?? 0) >= settings.runsPerDay) continue;

		const [lastJob] = await db
			.select({ createdAt: jobs.createdAt })
			.from(jobs)
			.where(
				and(
					eq(jobs.accountId, candidate.accountId),
					eq(jobs.type, "growth_run"),
				),
			)
			.orderBy(desc(jobs.createdAt))
			.limit(1);

		if (lastJob) {
			const activeWindowHours =
				settings.workingHoursStart <= settings.workingHoursEnd
					? settings.workingHoursEnd - settings.workingHoursStart
					: 24 - settings.workingHoursStart + settings.workingHoursEnd;
			let spacingMs =
				(Math.max(activeWindowHours, 1) * 60 * 60 * 1000) / settings.runsPerDay;
			// The hashtag engagement script enforces its own cooldown between
			// runs; never schedule sooner than that in this mode.
			if (
				settings.mode === "hashtag_engagement" &&
				settings.minHoursBetweenRuns > 0
			) {
				spacingMs = Math.max(
					spacingMs,
					settings.minHoursBetweenRuns * 60 * 60 * 1000,
				);
			}
			if (now.getTime() - lastJob.createdAt.getTime() < spacingMs) continue;
		}

		await enqueueJob(candidate.userId, candidate.accountId, "growth_run");
		created += 1;
	}

	return created;
}

/* ------------------------------------------------------------------ */
/* Worker claims                                                       */
/* ------------------------------------------------------------------ */

/** Atomically claim the next due job using SKIP LOCKED. */
export async function claimNextJob(workerName: string): Promise<Job | null> {
	const db = getDb();
	return db.transaction(async (tx) => {
		const rows = await tx
			.select()
			.from(jobs)
			.where(and(eq(jobs.status, "queued"), lte(jobs.scheduledFor, new Date())))
			.orderBy(desc(jobs.priority), asc(jobs.scheduledFor))
			.limit(1)
			.for("update", { skipLocked: true });

		const job = rows[0];
		if (!job) return null;

		const updated = await tx
			.update(jobs)
			.set({
				status: "running",
				lockedAt: new Date(),
				lockedBy: workerName,
				startedAt: new Date(),
				attempts: job.attempts + 1,
				updatedAt: new Date(),
			})
			.where(eq(jobs.id, job.id))
			.returning();
		return updated[0] ?? null;
	});
}

export async function updateJobProgress(
	jobId: string,
	progress: number,
): Promise<void> {
	const db = getDb();
	await db
		.update(jobs)
		.set({
			progress: Math.max(0, Math.min(100, progress)),
			updatedAt: new Date(),
		})
		.where(eq(jobs.id, jobId));
}

/** Requeue stuck jobs whose worker stopped heartbeating. */
export async function requeueStaleJobs(olderThanMinutes = 30): Promise<number> {
	const db = getDb();
	const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
	const rows = await db
		.update(jobs)
		.set({
			status: "queued",
			lockedAt: null,
			lockedBy: null,
			verificationCode: null,
			verificationRequestedAt: null,
			updatedAt: new Date(),
			error: "Requeued after worker timeout",
		})
		.where(
			and(
				inArray(jobs.status, ["running", "awaiting_code"]),
				lte(jobs.lockedAt, cutoff),
			),
		)
		.returning({ id: jobs.id });
	return rows.length;
}

export async function listQueuedJobs(limit = 50): Promise<Job[]> {
	const db = getDb();
	return db
		.select()
		.from(jobs)
		.where(inArray(jobs.status, ["queued", "running"]))
		.orderBy(asc(jobs.scheduledFor))
		.limit(limit);
}

export async function getJobById(jobId: string): Promise<Job | null> {
	const db = getDb();
	const rows = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
	return rows[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* Verification codes (Instagram email / 2FA challenges)              */
/* ------------------------------------------------------------------ */

/**
 * The worker calls this when Instagram asks for a code. The job leaves the
 * `running` state so the UI can show an input, and the account is flagged so
 * the accounts list shows why it is waiting.
 */
export async function requestJobVerification(jobId: string): Promise<void> {
	const db = getDb();
	const rows = await db
		.select({ accountId: jobs.accountId, status: jobs.status })
		.from(jobs)
		.where(eq(jobs.id, jobId))
		.limit(1);
	const job = rows[0];
	if (!job) return;
	if (job.status !== "queued" && job.status !== "running") return;

	await db
		.update(jobs)
		.set({
			status: "awaiting_code",
			verificationCode: null,
			verificationRequestedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(eq(jobs.id, jobId));

	await db
		.update(instagramAccounts)
		.set({ status: "verification_required", updatedAt: new Date() })
		.where(
			and(
				eq(instagramAccounts.id, job.accountId),
				eq(instagramAccounts.status, "active"),
			),
		);
}

/* ------------------------------------------------------------------ */
/* Security checks (reCAPTCHA and similar)                            */
/* ------------------------------------------------------------------ */

/**
 * Record that the worker is waiting for a human check in a visible browser.
 * The job stays `running` so the dashboard can show an in-progress card
 * instead of the parked security-check card. Returns false when the job is no
 * longer running (for example, the user canceled it).
 */
export async function markJobVerificationInProgress(
	jobId: string,
	params: { message: string; reason?: string | null },
): Promise<boolean> {
	const db = getDb();
	const rows = await db
		.select({ status: jobs.status })
		.from(jobs)
		.where(eq(jobs.id, jobId))
		.limit(1);
	if (rows[0]?.status !== "running") return false;

	const message = params.message;
	await db
		.insert(jobChallenges)
		.values({
			jobId,
			reason: params.reason || "challenge",
			message,
			pageUrl: null,
			screenshot: null,
		})
		.onConflictDoUpdate({
			target: jobChallenges.jobId,
			set: {
				reason: params.reason || "challenge",
				message,
				pageUrl: null,
				screenshot: null,
				updatedAt: new Date(),
			},
		});

	return true;
}

/** Clear the in-progress challenge marker once the check is gone. */
export async function clearJobVerification(jobId: string): Promise<void> {
	const db = getDb();
	await db.delete(jobChallenges).where(eq(jobChallenges.jobId, jobId));
}

/**
 * Queue a visible login check for an account whose headless run hit a human
 * check. The worker cannot show the check from inside a headless growth run,
 * so this hands off to a login check that opens the real browser session.
 */
async function queueAutomaticVerification(
	userId: string,
	accountId: string,
): Promise<void> {
	if (!serverEnv.workerVerifyVisible) return;

	const db = getDb();
	const [account] = await db
		.select({ status: instagramAccounts.status })
		.from(instagramAccounts)
		.where(eq(instagramAccounts.id, accountId))
		.limit(1);
	if (
		!account ||
		(account.status !== "active" && account.status !== "verification_required")
	) {
		return;
	}

	// Never stack verification jobs; the existing one is already on its way.
	const [existing] = await db
		.select({ id: jobs.id })
		.from(jobs)
		.where(
			and(
				eq(jobs.accountId, accountId),
				eq(jobs.type, "login_check"),
				inArray(jobs.status, [
					"queued",
					"running",
					"awaiting_code",
					"security_check",
				]),
			),
		)
		.limit(1);
	if (existing) return;

	await enqueueJob(userId, accountId, "login_check", { priority: 10 });
}

/**
 * The worker calls this when Instagram shows a check it cannot solve (e.g. a
 * reCAPTCHA). The job is parked in `security_check` so the dashboard can
 * explain what is needed; the original job is not retried automatically. When
 * visible verification is available, a separate login check is queued so the
 * user can finish the check in the worker's real browser session.
 *
 * The challenge details (reason, page URL, screenshot) are stored separately
 * from the job row: job lists are polled often and should not carry an image.
 */
export async function markJobSecurityCheck(
	jobId: string,
	params: {
		message: string;
		reason?: string | null;
		pageUrl?: string | null;
		screenshot?: string | null;
	},
): Promise<void> {
	const db = getDb();
	const rows = await db
		.select({
			accountId: jobs.accountId,
			status: jobs.status,
			type: jobs.type,
			userId: jobs.userId,
		})
		.from(jobs)
		.where(eq(jobs.id, jobId))
		.limit(1);
	const job = rows[0];
	if (!job) return;
	if (job.status !== "queued" && job.status !== "running") return;

	const message = params.message;
	await db
		.update(jobs)
		.set({
			status: "security_check",
			error: message,
			verificationCode: null,
			verificationRequestedAt: null,
			updatedAt: new Date(),
		})
		.where(eq(jobs.id, jobId));

	await db
		.insert(jobChallenges)
		.values({
			jobId,
			reason: params.reason || "challenge",
			message,
			pageUrl: params.pageUrl ?? null,
			screenshot: params.screenshot ?? null,
		})
		.onConflictDoUpdate({
			target: jobChallenges.jobId,
			set: {
				reason: params.reason || "challenge",
				message,
				pageUrl: params.pageUrl ?? null,
				screenshot: params.screenshot ?? null,
				updatedAt: new Date(),
			},
		});

	await db
		.update(instagramAccounts)
		.set({ lastError: message, updatedAt: new Date() })
		.where(eq(instagramAccounts.id, job.accountId));

	// Do not un-pause an account the user paused, and do not overwrite an
	// error state: the security-check card is driven by the job itself.
	await db
		.update(instagramAccounts)
		.set({ status: "verification_required", updatedAt: new Date() })
		.where(
			and(
				eq(instagramAccounts.id, job.accountId),
				inArray(instagramAccounts.status, ["active", "verification_required"]),
			),
		);

	// A headless run cannot show the check, so hand off to a visible login
	// check automatically. Login checks already run visibly and wait for the
	// user, so they are not re-queued (which would loop on timeout).
	if (job.type !== "login_check") {
		await queueAutomaticVerification(job.userId, job.accountId);
	}
}

/** Challenge details for one of the signed-in user's own jobs. */
export async function getJobChallenge(
	userId: string,
	jobId: string,
): Promise<{
	reason: string;
	message: string | null;
	pageUrl: string | null;
	screenshot: string | null;
} | null> {
	const db = getDb();
	const rows = await db
		.select({
			reason: jobChallenges.reason,
			message: jobChallenges.message,
			pageUrl: jobChallenges.pageUrl,
			screenshot: jobChallenges.screenshot,
		})
		.from(jobChallenges)
		.innerJoin(jobs, eq(jobChallenges.jobId, jobs.id))
		.where(and(eq(jobChallenges.jobId, jobId), eq(jobs.userId, userId)))
		.limit(1);
	return rows[0] ?? null;
}

/**
 * Read (and consume) the code the user submitted. Returns `null` while the
 * code has not arrived yet, which is what the worker polls for.
 */
export async function readJobVerification(
	jobId: string,
): Promise<string | null> {
	const db = getDb();
	const rows = await db
		.select({ code: jobs.verificationCode })
		.from(jobs)
		.where(eq(jobs.id, jobId))
		.limit(1);
	const code = rows[0]?.code ?? null;
	if (!code) return null;

	// One-time use: clear it and put the job back to work.
	await db
		.update(jobs)
		.set({
			verificationCode: null,
			verificationRequestedAt: null,
			status: "running",
			updatedAt: new Date(),
		})
		.where(eq(jobs.id, jobId));
	return code;
}

/** Store a code typed by the signed-in user for one of their own jobs. */
export async function submitJobVerification(params: {
	userId: string;
	accountId: string;
	jobId: string;
	code: string;
}): Promise<void> {
	const db = getDb();
	const rows = await db
		.select({ status: jobs.status })
		.from(jobs)
		.where(
			and(
				eq(jobs.id, params.jobId),
				eq(jobs.userId, params.userId),
				eq(jobs.accountId, params.accountId),
			),
		)
		.limit(1);
	const job = rows[0];
	if (!job) throw new Error("Job not found");
	if (job.status !== "awaiting_code") {
		throw new Error("This job is not waiting for a verification code");
	}

	await db
		.update(jobs)
		.set({ verificationCode: params.code, updatedAt: new Date() })
		.where(eq(jobs.id, params.jobId));
}

export async function countJobsByStatus(): Promise<Record<string, number>> {
	const db = getDb();
	const rows = await db
		.select({ status: jobs.status, value: count() })
		.from(jobs)
		.groupBy(jobs.status);
	return Object.fromEntries(rows.map((row) => [row.status, Number(row.value)]));
}
