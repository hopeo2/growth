import { and, eq, inArray, ne, sql } from "drizzle-orm";

import {
	accountStatsDaily,
	getDb,
	instagramAccounts,
	type Job,
	type JsonObject,
	jobChallenges,
	jobs,
	type Transaction,
} from "@/db";
import { logActivity } from "./logs.server";

export type JobStats = {
	likes?: number;
	follows?: number;
	unfollows?: number;
	comments?: number;
	stories?: number;
	dms?: number;
	errors?: number;
};

export type JobReport = {
	stats?: JobStats;
	followers?: number;
	following?: number;
	posts?: number;
	/** Public profile details fetched from the Instagram page, if available. */
	profileFetched?: boolean;
	fullName?: string | null;
	bio?: string | null;
	profilePicUrl?: string | null;
	result?: JsonObject;
};

function todayUtc(): string {
	return new Date().toISOString().slice(0, 10);
}

async function upsertDailyStats(
	tx: Transaction,
	params: {
		userId: string;
		accountId: string;
		stats: JobStats;
		followers?: number;
		following?: number;
		posts?: number;
	},
) {
	const { stats } = params;
	const set: Record<string, unknown> = {
		likes: sql`${accountStatsDaily.likes} + ${stats.likes ?? 0}`,
		follows: sql`${accountStatsDaily.follows} + ${stats.follows ?? 0}`,
		unfollows: sql`${accountStatsDaily.unfollows} + ${stats.unfollows ?? 0}`,
		comments: sql`${accountStatsDaily.comments} + ${stats.comments ?? 0}`,
		stories: sql`${accountStatsDaily.stories} + ${stats.stories ?? 0}`,
		dms: sql`${accountStatsDaily.dms} + ${stats.dms ?? 0}`,
		errors: sql`${accountStatsDaily.errors} + ${stats.errors ?? 0}`,
		updatedAt: new Date(),
	};
	if (typeof params.followers === "number") set.followers = params.followers;
	if (typeof params.following === "number") set.following = params.following;
	if (typeof params.posts === "number") set.posts = params.posts;

	await tx
		.insert(accountStatsDaily)
		.values({
			userId: params.userId,
			accountId: params.accountId,
			day: todayUtc(),
			likes: stats.likes ?? 0,
			follows: stats.follows ?? 0,
			unfollows: stats.unfollows ?? 0,
			comments: stats.comments ?? 0,
			stories: stats.stories ?? 0,
			dms: stats.dms ?? 0,
			errors: stats.errors ?? 0,
			followers: params.followers,
			following: params.following,
			posts: params.posts,
		})
		.onConflictDoUpdate({
			target: [accountStatsDaily.accountId, accountStatsDaily.day],
			set,
		});
}

/** Mark a job succeeded and fold its reported stats into the account. */
export async function applyJobSuccess(
	job: Job,
	report: JobReport,
): Promise<void> {
	// A job the user canceled must not be flipped back to "succeeded" when the
	// worker finishes tearing down the browser a moment later.
	if (job.status === "canceled") return;

	const db = getDb();
	const stats = report.stats ?? {};
	let applied = false;

	await db.transaction(async (tx) => {
		const updated = await tx
			.update(jobs)
			.set({
				status: "succeeded",
				progress: 100,
				finishedAt: new Date(),
				updatedAt: new Date(),
				error: null,
				result: { ...(report.result ?? {}), stats },
			})
			.where(and(eq(jobs.id, job.id), ne(jobs.status, "canceled")))
			.returning({ id: jobs.id });
		if (updated.length === 0) return;
		applied = true;

		// A successful job proves the session is healthy, but it must not
		// silently undo a user pause. Only pending/verification/error states
		// become active; paused stays paused.
		const [current] = await tx
			.select({ status: instagramAccounts.status })
			.from(instagramAccounts)
			.where(eq(instagramAccounts.id, job.accountId))
			.limit(1);
		const nextStatus = current?.status === "paused" ? "paused" : "active";

		await tx
			.update(instagramAccounts)
			.set({
				status: nextStatus,
				lastRunAt: new Date(),
				// Every successful job type signs in first, so a completed run
				// also proves the session is valid. Previously only explicit
				// login checks refreshed this, leaving "Last login" days stale.
				lastLoginAt: new Date(),
				lastError: null,
				...(typeof report.followers === "number"
					? { followers: report.followers }
					: {}),
				...(typeof report.following === "number"
					? { following: report.following }
					: {}),
				...(typeof report.posts === "number" ? { posts: report.posts } : {}),
				...(report.profileFetched
					? {
							fullName: report.fullName ?? null,
							bio: report.bio ?? null,
							profilePicUrl: report.profilePicUrl ?? null,
							profileSyncedAt: new Date(),
						}
					: {}),
				updatedAt: new Date(),
			})
			.where(eq(instagramAccounts.id, job.accountId));

		await upsertDailyStats(tx, {
			userId: job.userId,
			accountId: job.accountId,
			stats,
			followers: report.followers,
			following: report.following,
			posts: report.posts,
		});
	});

	if (!applied) return;

	// The worker may have stored an in-progress challenge while it waited in
	// the visible browser; the job is done, so the marker must not linger.
	await db.delete(jobChallenges).where(eq(jobChallenges.jobId, job.id));

	// A successful login check proves the account's human check is resolved.
	// Release any older parked run for the same account so its stale card does
	// not keep asking for a check that is already done.
	if (job.type === "login_check") {
		const parked = await db
			.update(jobs)
			.set({
				status: "canceled",
				error: null,
				verificationCode: null,
				verificationRequestedAt: null,
				finishedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(jobs.accountId, job.accountId),
					eq(jobs.status, "security_check"),
					ne(jobs.id, job.id),
				),
			)
			.returning({ id: jobs.id });
		if (parked.length > 0) {
			await db.delete(jobChallenges).where(
				inArray(
					jobChallenges.jobId,
					parked.map((row) => row.id),
				),
			);
		}
	}

	await logActivity({
		userId: job.userId,
		accountId: job.accountId,
		jobId: job.id,
		action: "info",
		message: `Job ${job.type} completed`,
		detail: { stats, result: report.result ?? {} },
	});
}

/** Record a failure; retry while attempts remain, otherwise mark failed. */
export async function applyJobFailure(
	job: Job,
	message: string,
): Promise<"queued" | "failed"> {
	// The user canceled the job; do not retry it or mark it failed.
	if (job.status === "canceled") return "failed";

	const db = getDb();
	const canRetry = job.attempts < job.maxAttempts;
	const trimmed = message.slice(0, 2000);

	if (canRetry) {
		const backoffMs = 60_000 * Math.max(1, job.attempts);
		const retried = await db
			.update(jobs)
			.set({
				status: "queued",
				lockedAt: null,
				lockedBy: null,
				error: trimmed,
				scheduledFor: new Date(Date.now() + backoffMs),
				updatedAt: new Date(),
			})
			.where(and(eq(jobs.id, job.id), ne(jobs.status, "canceled")))
			.returning({ id: jobs.id });
		if (retried.length === 0) return "failed";
		await db.delete(jobChallenges).where(eq(jobChallenges.jobId, job.id));
		await logActivity({
			userId: job.userId,
			accountId: job.accountId,
			jobId: job.id,
			action: "warning",
			message: `Job ${job.type} failed, retrying: ${trimmed}`,
		});
		return "queued";
	}

	let applied = false;
	await db.transaction(async (tx) => {
		const updated = await tx
			.update(jobs)
			.set({
				status: "failed",
				finishedAt: new Date(),
				updatedAt: new Date(),
				error: trimmed,
			})
			.where(and(eq(jobs.id, job.id), ne(jobs.status, "canceled")))
			.returning({ id: jobs.id });
		if (updated.length === 0) return;
		applied = true;

		await tx
			.update(instagramAccounts)
			.set({
				status: "error",
				lastError: trimmed,
				lastRunAt: new Date(),
				updatedAt: new Date(),
			})
			.where(eq(instagramAccounts.id, job.accountId));

		await upsertDailyStats(tx, {
			userId: job.userId,
			accountId: job.accountId,
			stats: { errors: 1 },
		});
	});

	if (!applied) return "failed";

	await db.delete(jobChallenges).where(eq(jobChallenges.jobId, job.id));

	await logActivity({
		userId: job.userId,
		accountId: job.accountId,
		jobId: job.id,
		action: "error",
		message: `Job ${job.type} failed: ${trimmed}`,
	});
	return "failed";
}

/** Called when a login_check job proves the credentials work. */
export async function markAccountVerified(
	accountId: string,
	profile: { followers?: number; following?: number; posts?: number } = {},
): Promise<void> {
	const db = getDb();
	const [current] = await db
		.select({ status: instagramAccounts.status })
		.from(instagramAccounts)
		.where(eq(instagramAccounts.id, accountId))
		.limit(1);
	await db
		.update(instagramAccounts)
		.set({
			status: current?.status === "paused" ? "paused" : "active",
			lastLoginAt: new Date(),
			lastError: null,
			...(typeof profile.followers === "number"
				? { followers: profile.followers }
				: {}),
			...(typeof profile.following === "number"
				? { following: profile.following }
				: {}),
			...(typeof profile.posts === "number" ? { posts: profile.posts } : {}),
			updatedAt: new Date(),
		})
		.where(eq(instagramAccounts.id, accountId));
}
