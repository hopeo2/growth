import { createMiddleware } from "@tanstack/react-start";

import { getAuthenticatedProfile } from "./auth.server";

/**
 * Server-function middlewares live in this module (not in a `*.server.*` file)
 * because client-reachable `.functions.ts` files need to reference the
 * middleware objects. Their server-only dependencies are imported at the top
 * but only used inside the `.server()` callbacks, so the Start compiler strips
 * them from the client build.
 */

/** Require an authenticated, non-suspended user. */
export const authMiddleware = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		const profile = await getAuthenticatedProfile();
		if (!profile) {
			throw new Error("Unauthorized");
		}
		if (profile.status !== "active") {
			throw new Error("This account has been suspended");
		}

		return next({
			context: {
				user: { id: profile.id, email: profile.email },
				profile,
			},
		});
	},
);

/** Require an authenticated admin. */
export const adminMiddleware = createMiddleware({ type: "function" })
	.middleware([authMiddleware])
	.server(async ({ next, context }) => {
		if (context.profile.role !== "admin") {
			throw new Error("Forbidden: admins only");
		}
		return next();
	});
