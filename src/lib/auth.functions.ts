import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getServiceSettings } from "@/server/service.server";
import {
	authenticateUser,
	getAuthenticatedProfile,
	registerUser,
	toSessionUser,
} from "./auth.server";
import { destroyUserSession } from "./session.server";

const emailField = z
	.string()
	.trim()
	.min(3, "Email is required")
	.max(255)
	.email("Enter a valid email address");

const registerSchema = z.object({
	email: emailField,
	password: z
		.string()
		.min(8, "Password must be at least 8 characters")
		.max(200),
	displayName: z.string().trim().max(120).optional(),
});

const loginSchema = z.object({
	email: emailField,
	password: z.string().min(1, "Password is required").max(200),
});

/**
 * Returns the current session user (or null) as a plain, serializable object.
 * Used by the root route `beforeLoad` to populate router context.
 */
export const getCurrentUser = createServerFn({ method: "GET" }).handler(
	async () => {
		try {
			const profile = await getAuthenticatedProfile();
			// A suspended account must look signed out to the router too, not
			// just to server functions, otherwise the shell loads and every
			// action fails with a confusing error.
			if (!profile || profile.status !== "active") return null;
			return toSessionUser(profile);
		} catch {
			// Missing config or a database hiccup should not crash SSR.
			return null;
		}
	},
);

/** Public, unauthenticated config used by the signup page. */
export const getPublicConfig = createServerFn({ method: "GET" }).handler(
	async () => {
		try {
			const settings = await getServiceSettings();
			return {
				registrationOpen: settings.registrationOpen,
				maintenanceMode: settings.maintenanceMode,
				maxAccountsPerUser: settings.maxAccountsPerUser,
			};
		} catch {
			return {
				registrationOpen: true,
				maintenanceMode: false,
				maxAccountsPerUser: 3,
			};
		}
	},
);

/** Create a local account and log in. */
export const signUpFn = createServerFn({ method: "POST" })
	.validator(registerSchema)
	.handler(async ({ data }) => {
		const settings = await getServiceSettings();
		if (!settings.registrationOpen) {
			throw new Error("Registration is currently closed.");
		}
		const profile = await registerUser(data);
		return toSessionUser(profile);
	});

/** Verify credentials and log in. */
export const signInFn = createServerFn({ method: "POST" })
	.validator(loginSchema)
	.handler(async ({ data }) => {
		const profile = await authenticateUser(data.email, data.password);
		return toSessionUser(profile);
	});

/** Destroy the current session. */
export const signOutFn = createServerFn({ method: "POST" }).handler(
	async () => {
		await destroyUserSession();
		return { ok: true };
	},
);
