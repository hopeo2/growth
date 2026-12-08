import { and, desc, eq, inArray, max, sql } from "drizzle-orm";

import {
	activityLogs,
	getDb,
	growthSettings,
	instagramAccounts,
	jobs,
} from "@/db";
import { encryptSecret } from "@/lib/crypto.server";
import {
	cancelActiveJobsForAccount,
	enqueueJob,
	expireStaleCodeJobs,
} from "./jobs.server";
import { getServiceSettings } from "./service.server";

/** Columns that are safe to send to the browser (never `credentials`). */
const publicColumns = {
	id: instagramAccounts.id,
	username: instagramAccounts.username,
	proxyUrl: instagramAccounts.proxyUrl,
	status: instagramAccounts.status,
	followers: instagramAccounts.followers,
	following: instagramAccounts.following,
	posts: instagramAccounts.posts,
	fullName: instagramAccounts.fullName,
	bio: instagramAccounts.bio,
	profilePicUrl: instagramAccounts.profilePicUrl,
	profileSyncedAt: instagramAccounts.profileSyncedAt,
	lastLoginAt: instagramAccounts.lastLoginAt,
	lastRunAt: instagramAccounts.lastRunAt,
	lastError: instagramAccounts.lastError,
	createdAt: instagramAccounts.createdAt,
	updatedAt: instagramAccounts.updatedAt,
};

export interface AccountSummary {
	id: string;
	username: string;
	proxyUrl: string | null;
	status: "pending" | "active" | "paused" | "error" | "verification_required";
	followers: number;
	following: number;
	posts: number;
	fullName: string | null;
	bio: string | null;
	profilePicUrl: string | null;
	profileSyncedAt: Date | null;
	lastLoginAt: Date | null;
	lastRunAt: Date | null;
	lastError: string | null;
	createdAt: Date;
	updatedAt: Date;
	growthEnabled: boolean;
	/** Account zone used to group daily stats (from growth settings). */
	timezone: string;
}

export async function listAccounts(userId: string): Promise<AccountSummary[]> {
	return loadAccountSummaries(userId);
}

export async function getAccountSummary(
	userId: string,
	accountId: string,
): Promise<AccountSummary | null> {
	const [account] = await loadAccountSummaries(userId, accountId);
	return account ?? null;
}

async function loadAccountSummaries(
	userId: string,
	accountId?: string,
): Promise<AccountSummary[]> {
	const db = getDb();
	await expireStaleCodeJobs();
	const accounts = await db
		.select(publicColumns)
		.from(instagramAccounts)
		.where(
			accountId
				? and(
						eq(instagramAccounts.userId, userId),
						eq(instagramAccounts.id, accountId),
					)
				: eq(instagramAccounts.userId, userId),
		)
		.orderBy(desc(instagramAccounts.createdAt));

	if (accounts.length === 0) return [];

	const accountIds = accounts.map((account) => account.id);
	const [settingsRows, loginRows, runRows] = await Promise.all([
		db
			.select({
				accountId: growthSettings.accountId,
				enabled: growthSettings.enabled,
				timezone: growthSettings.timezone,
			})
			.from(growthSettings)
			.where(inArray(growthSettings.accountId, accountIds)),
		// The stored columns are maintained by job completion/cancellation, but
		// old rows (and runs interrupted before they could report back) can be
		// stale. Derive the visible values from the source of truth as well so
		// the account page never shows an older login/run than the database
		// actually has.
		db
			.select({
				accountId: activityLogs.accountId,
				at: max(activityLogs.createdAt),
			})
			.from(activityLogs)
			.where(
				and(
					inArray(activityLogs.accountId, accountIds),
					eq(activityLogs.action, "login"),
				),
			)
			.groupBy(activityLogs.accountId),
		db
			.select({
				accountId: jobs.accountId,
				at: sql<Date | null>`max(coalesce(${jobs.finishedAt}, ${jobs.startedAt}))`,
			})
			.from(jobs)
			.where(inArray(jobs.accountId, accountIds))
			.groupBy(jobs.accountId),
	]);
	const enabledMap = new Map(
		settingsRows.map((row) => [row.accountId, row.enabled]),
	);
	const timezoneMap = new Map(
		settingsRows.map((row) => [row.accountId, row.timezone]),
	);
	const lastLoginMap = new Map(loginRows.map((row) => [row.accountId, row.at]));
	const lastRunMap = new Map(runRows.map((row) => [row.accountId, row.at]));

	return accounts.map((account) => ({
		...account,
		lastLoginAt: latestDate(
			account.lastLoginAt,
			lastLoginMap.get(account.id) ?? null,
		),
		lastRunAt: latestDate(
			account.lastRunAt,
			lastRunMap.get(account.id) ?? null,
		),
		// A paused account never runs, even if its master switch is still on
		// (rows paused before the two switches were kept in sync). Report the
		// effective state so the dashboard and accounts table agree.
		growthEnabled:
			(account.status === "paused" ? false : enabledMap.get(account.id)) ??
			false,
		timezone: timezoneMap.get(account.id) ?? "UTC",
	}));
}

/** Newest valid date, ignoring missing values. */
function latestDate(
	...candidates: Array<Date | string | null | undefined>
): Date | null {
	let latest: Date | null = null;
	for (const candidate of candidates) {
		if (!candidate) continue;
		const date = candidate instanceof Date ? candidate : new Date(candidate);
		if (Number.isNaN(date.getTime())) continue;
		if (!latest || date.getTime() > latest.getTime()) latest = date;
	}
	return latest;
}

export async function createAccount(
	userId: string,
	input: { username: string; password: string; proxyUrl: string | null },
): Promise<{ id: string }> {
	const db = getDb();
	const service = await getServiceSettings();
	const credentials = encryptSecret(input.password);

	const account = await db.transaction(async (tx) => {
		// Serialize account creation per user so two concurrent requests cannot
		// both pass the limit check and exceed `max_accounts_per_user`.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);

		const existing = await tx
			.select({ id: instagramAccounts.id })
			.from(instagramAccounts)
			.where(eq(instagramAccounts.userId, userId));

		if (
			service.maxAccountsPerUser > 0 &&
			existing.length >= service.maxAccountsPerUser
		) {
			throw new Error(
				`Account limit reached (${service.maxAccountsPerUser} per user)`,
			);
		}

		const inserted = await tx
			.insert(instagramAccounts)
			.values({
				userId,
				username: input.username,
				credentials,
				proxyUrl: input.proxyUrl,
				status: "pending",
			})
			.returning({ id: instagramAccounts.id });

		const created = inserted[0];
		if (!created) throw new Error("Could not create the account");

		await tx.insert(growthSettings).values({
			accountId: created.id,
			enabled: true,
			mode: "hashtag_engagement",
			likesPerDay: service.defaultLikesPerDay,
			followsPerDay: service.defaultFollowsPerDay,
			unfollowsPerDay: service.defaultUnfollowsPerDay,
			commentsPerDay: service.defaultCommentsPerDay,
			// Match the growth-friendly defaults of hashtag_engagement.py.
			followPercentage: 100,
			commentPercentage: 75,
			maxFollowDifference: 5000,
			maxPostAgeDays: 14,
		});

		return created;
	});

	// Ask the worker to verify the credentials straight away.
	await enqueueJob(userId, account.id, "login_check");

	return { id: account.id };
}

export async function updateAccount(
	userId: string,
	input: {
		accountId: string;
		proxyUrl: string | null;
		status?: "active" | "paused";
	},
): Promise<void> {
	const db = getDb();
	await db.transaction(async (tx) => {
		const updated = await tx
			.update(instagramAccounts)
			.set({
				proxyUrl: input.proxyUrl,
				...(input.status ? { status: input.status } : {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(instagramAccounts.id, input.accountId),
					eq(instagramAccounts.userId, userId),
				),
			)
			.returning({ id: instagramAccounts.id });
		if (updated.length === 0 || !input.status) return;

		// Account pause and the growth master switch are two views of the same
		// decision. Keeping them in sync stops the UI from showing "Growth
		// paused" next to "Growth on" for the same account.
		const enabled = input.status === "active";
		const settingsUpdated = await tx
			.update(growthSettings)
			.set({ enabled, updatedAt: new Date() })
			.where(eq(growthSettings.accountId, input.accountId))
			.returning({ id: growthSettings.id });
		if (settingsUpdated.length === 0) {
			await tx
				.insert(growthSettings)
				.values({ accountId: input.accountId, enabled })
				.onConflictDoNothing();
		}
	});

	// Callers cannot be trusted to cancel first; pausing the account must stop
	// a run that is already in flight.
	if (input.status === "paused") {
		await cancelActiveJobsForAccount(userId, input.accountId);
	}
}

export async function updateAccountPassword(
	userId: string,
	input: { accountId: string; password: string },
): Promise<void> {
	const db = getDb();
	const updated = await db
		.update(instagramAccounts)
		.set({
			credentials: encryptSecret(input.password),
			status: "pending",
			lastError: null,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(instagramAccounts.id, input.accountId),
				eq(instagramAccounts.userId, userId),
			),
		)
		.returning({ id: instagramAccounts.id });

	if (updated.length === 0) throw new Error("Account not found");

	// A run already in flight holds a session created with the old password.
	// Stop it rather than letting it finish and mark the account healthy
	// while the new password is still unverified.
	await cancelActiveJobsForAccount(userId, input.accountId);

	// A new password must be verified immediately, otherwise the account stays
	// "pending" and the scheduler never picks it up again.
	await enqueueJob(userId, input.accountId, "login_check");
}

export async function deleteAccount(
	userId: string,
	accountId: string,
): Promise<void> {
	// Stop in-flight work first. The delete cascades the job rows, so without
	// this the worker's cancellation poll would suddenly see no job and keep
	// performing live actions with the deleted account's session.
	await cancelActiveJobsForAccount(userId, accountId);

	const db = getDb();
	await db
		.delete(instagramAccounts)
		.where(
			and(
				eq(instagramAccounts.id, accountId),
				eq(instagramAccounts.userId, userId),
			),
		);
}
