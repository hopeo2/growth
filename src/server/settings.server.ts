import { and, eq } from "drizzle-orm";
import type { z } from "zod";

import {
	type GrowthSettings,
	getDb,
	growthSettings,
	instagramAccounts,
} from "@/db";
import type { growthSettingsSchema } from "@/lib/schemas";
import { requireOwnedAccount } from "./access.server";

type GrowthSettingsInput = z.infer<typeof growthSettingsSchema>;

/**
 * The first migration created every row with these very conservative values.
 * Later defaults were raised to 100% follows / 75% comments and a 5000
 * follower-difference limit, but existing rows kept the old numbers, so
 * hashtag-engagement runs followed/commented on only a handful of posts.
 * Upgrade only the untouched legacy combination; an explicit choice is never
 * overwritten.
 */
const LEGACY_DEFAULTS = {
	followPercentage: 30,
	commentPercentage: 10,
	maxFollowDifference: 300,
} as const;

const CURRENT_DEFAULTS = {
	followPercentage: 100,
	commentPercentage: 75,
	maxFollowDifference: 5000,
} as const;

function usesLegacyDefaults(row: GrowthSettings): boolean {
	const untouched = row.updatedAt.getTime() - row.createdAt.getTime() < 60_000;
	return (
		untouched &&
		row.followPercentage === LEGACY_DEFAULTS.followPercentage &&
		row.commentPercentage === LEGACY_DEFAULTS.commentPercentage &&
		row.maxFollowDifference === LEGACY_DEFAULTS.maxFollowDifference
	);
}

/** Load growth settings for an account, creating the row if missing. */
export async function ensureGrowthSettings(
	accountId: string,
): Promise<GrowthSettings> {
	const db = getDb();
	const rows = await db
		.select()
		.from(growthSettings)
		.where(eq(growthSettings.accountId, accountId))
		.limit(1);
	if (rows[0]) {
		if (!usesLegacyDefaults(rows[0])) return rows[0];

		const upgraded = await db
			.update(growthSettings)
			.set({ ...CURRENT_DEFAULTS, updatedAt: new Date() })
			.where(eq(growthSettings.id, rows[0].id))
			.returning();
		return upgraded[0] ?? rows[0];
	}

	const inserted = await db
		.insert(growthSettings)
		.values({ accountId })
		.onConflictDoNothing()
		.returning();
	if (inserted[0]) return inserted[0];

	const retry = await db
		.select()
		.from(growthSettings)
		.where(eq(growthSettings.accountId, accountId))
		.limit(1);
	if (!retry[0]) throw new Error("Could not load growth settings");
	return retry[0];
}

export async function getGrowthSettings(
	userId: string,
	accountId: string,
): Promise<GrowthSettings> {
	const account = await requireOwnedAccount(userId, accountId);
	const settings = await ensureGrowthSettings(accountId);
	// Mirror the effective state shown elsewhere: a paused account is not
	// running growth even if the stored switch is still on from before the two
	// controls were kept in sync.
	if (account.status === "paused") return { ...settings, enabled: false };
	return settings;
}

export async function saveGrowthSettings(
	userId: string,
	input: GrowthSettingsInput,
): Promise<GrowthSettings> {
	await requireOwnedAccount(userId, input.accountId);
	await ensureGrowthSettings(input.accountId);

	const db = getDb();
	const { accountId, ...values } = input;
	const rows = await db
		.update(growthSettings)
		.set({ ...values, updatedAt: new Date() })
		.where(eq(growthSettings.accountId, accountId))
		.returning();

	// Turning the master switch back on is also a resume: otherwise the
	// account would stay hidden from the scheduler while the settings page
	// says growth is enabled.
	if (values.enabled) {
		await db
			.update(instagramAccounts)
			.set({ status: "active", updatedAt: new Date() })
			.where(
				and(
					eq(instagramAccounts.id, accountId),
					eq(instagramAccounts.status, "paused"),
				),
			);
	}
	return rows[0];
}
