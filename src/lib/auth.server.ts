import { eq } from "drizzle-orm";

import { getDb, type Profile, profiles } from "@/db";
import { hashPassword, verifyPassword } from "./password.server";
import { createUserSession, getUserSession } from "./session.server";

export interface SessionUser {
	id: string;
	email: string;
	displayName: string | null;
	role: "user" | "admin";
	status: "active" | "suspended";
}

export function toSessionUser(profile: Profile): SessionUser {
	return {
		id: profile.id,
		email: profile.email,
		displayName: profile.displayName,
		role: profile.role,
		status: profile.status,
	};
}

function adminEmails(): string[] {
	return (process.env.ADMIN_EMAILS ?? "")
		.split(",")
		.map((entry) => entry.trim().toLowerCase())
		.filter(Boolean);
}

export interface RegisterInput {
	email: string;
	password: string;
	displayName?: string;
}

/** Create a local user account and start a session for it. */
export async function registerUser(input: RegisterInput): Promise<Profile> {
	const db = getDb();
	const email = input.email.trim().toLowerCase();

	const existing = await db.query.profiles.findFirst({
		where: eq(profiles.email, email),
	});
	if (existing) {
		throw new Error("An account with that email already exists.");
	}

	const inserted = await db
		.insert(profiles)
		.values({
			email,
			displayName: input.displayName?.trim() || null,
			passwordHash: hashPassword(input.password),
			role: adminEmails().includes(email) ? "admin" : "user",
		})
		.returning();

	const profile = inserted[0];
	if (!profile) {
		throw new Error("Could not create the account.");
	}

	await createUserSession(profile.id);
	return profile;
}

/** Verify credentials and start a session. Throws on failure. */
export async function authenticateUser(
	email: string,
	password: string,
): Promise<Profile> {
	const db = getDb();
	const profile = await db.query.profiles.findFirst({
		where: eq(profiles.email, email.trim().toLowerCase()),
	});

	if (!profile || !verifyPassword(password, profile.passwordHash)) {
		throw new Error("Invalid email or password.");
	}
	if (profile.status === "suspended") {
		throw new Error("This account has been suspended.");
	}

	const synced = await syncAdminRole(profile);
	await createUserSession(synced.id);
	return synced;
}

/** Promote an account whose email is listed in `ADMIN_EMAILS`. */
export async function syncAdminRole(profile: Profile): Promise<Profile> {
	if (profile.role === "admin" || !adminEmails().includes(profile.email)) {
		return profile;
	}
	const db = getDb();
	await db
		.update(profiles)
		.set({ role: "admin", updatedAt: new Date() })
		.where(eq(profiles.id, profile.id));
	return { ...profile, role: "admin" };
}

/**
 * Resolve the signed-in profile (admin role kept in sync) or `null`.
 * Used by the auth middleware and the `getCurrentUser` server function.
 */
export async function getAuthenticatedProfile(): Promise<Profile | null> {
	const profile = await getUserSession();
	if (!profile) return null;

	// Throttled presence update (at most once every 5 minutes).
	if (
		!profile.lastSeenAt ||
		Date.now() - profile.lastSeenAt.getTime() > 5 * 60 * 1000
	) {
		const db = getDb();
		await db
			.update(profiles)
			.set({ lastSeenAt: new Date() })
			.where(eq(profiles.id, profile.id));
	}

	return syncAdminRole(profile);
}
