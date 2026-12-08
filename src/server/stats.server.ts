import { and, eq, inArray, lte, ne, sql } from "drizzle-orm";

import {
	accountStatsDaily,
	getDb,
	growthSettings,
	instagramAccounts,
	type Job,
	type JsonObject,
	jobChallenges,
	jobs,
	type Transaction,
} from "@/db";
import { dayInTimeZone } from "@/lib/timezone";
import { closeBrowserView } from "./browser-view.server";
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
	const [settings] = await tx
		.select({ timezone: growthSettings.timezone })
		.from(growthSettings)
		.where(eq(growthSettings.accountId, params.accountId))
		.limit(1);
	const day = dayInTimeZone(new Date(), settings?.timezone ?? "UTC");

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
			day,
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
	workerName?: string,
): Promise<void> {
	// A job the user canceled must not be flipped back to "succeeded" when the
	// worker finishes tearing down the browser a moment later.
	if (job.status === "canceled") return;
	// Ignore a late report from a worker whose lock expired and whose job was
	// already requeued (possibly claimed by another worker).
	if (workerName && job.lockedBy && job.lockedBy !== workerName) return;
	if (
		job.status !== "running" &&
		job.status !== "awaiting_code" &&
		job.status !== "security_check"
	) {
		return;
	}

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
			.where(
				and(
					eq(jobs.id, job.id),
					// Re-check the live row instead of trusting the snapshot:
					// a cancel, a stale requeue or another worker's completion
					// may have landed since the worker report arrived.
					inArray(jobs.status, ["running", "awaiting_code", "security_check"]),
					...(workerName ? [eq(jobs.lockedBy, workerName)] : []),
				),
			)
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
							// Instagram does not always render every field. Only
							// overwrite what the worker actually read, otherwise a
							// partial page load would erase a good bio or avatar.
							...(report.fullName ? { fullName: report.fullName } : {}),
							...(report.bio ? { bio: report.bio } : {}),
							...(report.profilePicUrl
								? { profilePicUrl: report.profilePicUrl }
								: {}),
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
	closeBrowserView(job.id);

	// A successful login check proves the account's human check is resolved.
	// Release older parked runs for the same account. A run parked during its
	// login (progress <= 30) never performed any actions, so it can start
	// again automatically; a run parked later is canceled instead of repeating
	// work it already did.
	if (job.type === "login_check") {
		const parked = await db
			.update(jobs)
			.set({
				status: "queued",
				error: null,
				progress: 0,
				attempts: 0,
				verificationCode: null,
				verificationRequestedAt: null,
				lockedAt: null,
				lockedBy: null,
				startedAt: null,
				finishedAt: null,
				scheduledFor: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(jobs.accountId, job.accountId),
					eq(jobs.status, "security_check"),
					lte(jobs.progress, 30),
					ne(jobs.id, job.id),
				),
			)
			.returning({ id: jobs.id });

		const canceled = await db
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
					sql`${jobs.progress} > 30`,
					ne(jobs.id, job.id),
				),
			)
			.returning({ id: jobs.id });

		const released = [...parked, ...canceled];
		if (released.length > 0) {
			await db.delete(jobChallenges).where(
				inArray(
					jobChallenges.jobId,
					released.map((row) => row.id),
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
	workerName?: string,
): Promise<"queued" | "failed"> {
	// The user canceled the job; do not retry it or mark it failed.
	if (job.status === "canceled") return "failed";
	// A stale worker must not retry/fail a job that was requeued and claimed
	// elsewhere, and a report for an already-terminal job is a no-op.
	if (workerName && job.lockedBy && job.lockedBy !== workerName) {
		return "failed";
	}
	if (
		job.status !== "running" &&
		job.status !== "awaiting_code" &&
		job.status !== "security_check"
	) {
		return "failed";
	}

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
			.where(
				and(
					eq(jobs.id, job.id),
					inArray(jobs.status, ["running", "awaiting_code", "security_check"]),
					...(workerName ? [eq(jobs.lockedBy, workerName)] : []),
				),
			)
			.returning({ id: jobs.id });
		if (retried.length === 0) return "failed";
		await db.delete(jobChallenges).where(eq(jobChallenges.jobId, job.id));
		closeBrowserView(job.id);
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
			.where(
				and(
					eq(jobs.id, job.id),
					inArray(jobs.status, ["running", "awaiting_code", "security_check"]),
					...(workerName ? [eq(jobs.lockedBy, workerName)] : []),
				),
			)
			.returning({ id: jobs.id });
		if (updated.length === 0) return;
		applied = true;

		// A failure must not un-pause an account the user deliberately
		// stopped; only active/verification states become "error".
		const [current] = await tx
			.select({ status: instagramAccounts.status })
			.from(instagramAccounts)
			.where(eq(instagramAccounts.id, job.accountId))
			.limit(1);

		await tx
			.update(instagramAccounts)
			.set({
				status: current?.status === "paused" ? "paused" : "error",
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
	closeBrowserView(job.id);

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
