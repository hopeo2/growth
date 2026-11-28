import { createHash, randomBytes } from "node:crypto";

import {
	deleteCookie,
	getCookie,
	getRequestHeader,
	setCookie,
} from "@tanstack/react-start/server";
import { and, eq, gt, lt } from "drizzle-orm";

import { getDb, type Profile, profiles, sessions } from "@/db";

/**
 * Local, cookie-based login sessions.
 *
 * A random token is stored in an httpOnly cookie; the database only ever sees
 * its SHA-256 hash. Expired rows are pruned lazily whenever a new session is
 * created.
 */

const COOKIE_NAME = "growly_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const TOUCH_INTERVAL_MS = 1000 * 60 * 5; // update last-used at most every 5 min

function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

function cookieOptions() {
	const origin = process.env.APP_ORIGIN ?? "http://localhost:3000";
	return {
		path: "/",
		httpOnly: true,
		sameSite: "lax" as const,
		secure: origin.startsWith("https://"),
		maxAge: Math.floor(SESSION_TTL_MS / 1000),
	};
}

/** Create a session for `userId` and set the session cookie. */
export async function createUserSession(userId: string): Promise<void> {
	const db = getDb();
	const token = randomBytes(32).toString("base64url");
	const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

	await db.insert(sessions).values({
		userId,
		tokenHash: hashToken(token),
		userAgent: getRequestHeader("user-agent") ?? null,
		expiresAt,
	});

	// Opportunistic cleanup of this user's expired sessions.
	await db
		.delete(sessions)
		.where(
			and(eq(sessions.userId, userId), lt(sessions.expiresAt, new Date())),
		);

	setCookie(COOKIE_NAME, token, cookieOptions());
}

/** Resolve the signed-in profile from the session cookie, or `null`. */
export async function getUserSession(): Promise<Profile | null> {
	const token = getCookie(COOKIE_NAME);
	if (!token) return null;

	const db = getDb();
	const rows = await db
		.select({
			profile: profiles,
			sessionId: sessions.id,
			lastUsedAt: sessions.lastUsedAt,
		})
		.from(sessions)
		.innerJoin(profiles, eq(profiles.id, sessions.userId))
		.where(
			and(
				eq(sessions.tokenHash, hashToken(token)),
				gt(sessions.expiresAt, new Date()),
			),
		)
		.limit(1);

	const row = rows[0];
	if (!row) {
		deleteCookie(COOKIE_NAME, { path: "/" });
		return null;
	}
	if (row.profile.status !== "active") return null;

	const now = Date.now();
	if (now - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
		await db
			.update(sessions)
			.set({ lastUsedAt: new Date(now) })
			.where(eq(sessions.id, row.sessionId));
	}

	return row.profile;
}

/** Delete the current session row (if any) and clear the cookie. */
export async function destroyUserSession(): Promise<void> {
	const token = getCookie(COOKIE_NAME);
	if (token) {
		const db = getDb();
		await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
	}
	deleteCookie(COOKIE_NAME, { path: "/" });
}
