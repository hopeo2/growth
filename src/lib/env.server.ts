/**
 * Server-side environment access. Read values inside request handlers or
 * server-only modules, never at module scope in isomorphic code.
 */

function requiredAny(names: string[]): string {
	for (const name of names) {
		const value = process.env[name];
		if (value) return value;
	}
	throw new Error(
		`Missing required environment variable (${names.join(" or ")}). Copy .env.example to .env and fill it in.`,
	);
}

function required(name: string): string {
	return requiredAny([name]);
}

function optional(name: string, fallback: string): string {
	return process.env[name] ?? fallback;
}

export const serverEnv = {
	get databaseUrl() {
		return required("DATABASE_URL");
	},
	get encryptionKey() {
		return required("CREDENTIALS_ENCRYPTION_KEY");
	},
	get appOrigin() {
		return optional("APP_ORIGIN", "http://localhost:3000");
	},
	/** Shared bearer token that the Python worker uses to call the worker API. */
	get workerApiToken() {
		return required("WORKER_API_TOKEN");
	},
	/**
	 * Whether the worker can open a visible browser window to solve Instagram
	 * human checks. When enabled, a parked headless run automatically queues a
	 * visible login check so the user does not have to press retry.
	 */
	get workerVerifyVisible() {
		const value = optional("WORKER_VERIFY_VISIBLE", "false").toLowerCase();
		return ["1", "true", "yes", "on"].includes(value);
	},
};
