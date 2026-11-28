import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Password hashing with scrypt (a memory-hard KDF from Node's `crypto`).
 *
 * Stored format — a `$`-separated record so the parameters travel with the
 * hash and can be upgraded later without breaking existing logins:
 *
 *   scrypt$<N>$<r>$<p>$<salt-base64url>$<hash-base64url>
 */

const KEY_LENGTH = 64;
const PARAMS = { N: 16_384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
	const salt = randomBytes(16);
	const hash = scryptSync(password, salt, KEY_LENGTH, PARAMS);
	return [
		"scrypt",
		PARAMS.N,
		PARAMS.r,
		PARAMS.p,
		salt.toString("base64url"),
		hash.toString("base64url"),
	].join("$");
}

export function verifyPassword(
	password: string,
	stored: string | null | undefined,
): boolean {
	if (!stored) return false;

	const [scheme, n, r, p, saltPart, hashPart] = stored.split("$");
	if (scheme !== "scrypt" || !n || !r || !p || !saltPart || !hashPart) {
		return false;
	}

	const expected = Buffer.from(hashPart, "base64url");
	const actual = scryptSync(
		password,
		Buffer.from(saltPart, "base64url"),
		expected.length,
		{
			N: Number(n),
			r: Number(r),
			p: Number(p),
		},
	);

	if (actual.length !== expected.length) return false;
	return timingSafeEqual(actual, expected);
}
