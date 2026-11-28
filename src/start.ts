import { createMiddleware, createStart } from "@tanstack/react-start";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Normalized `scheme://host:port`, or `null` if the value is not a URL. */
function originOf(value: string | null | undefined): string | null {
	if (!value) return null;
	try {
		return new URL(value).origin;
	} catch {
		return null;
	}
}

/**
 * Reject cross-origin state-changing requests. Server functions and server
 * routes are same-origin from the browser, so an `Origin` header that does not
 * match our app origin indicates CSRF. Requests without an `Origin` header
 * (SSR, internal calls, the Python worker using a bearer token) are allowed.
 *
 * The check compares against the origin the request actually arrived on, not
 * just `APP_ORIGIN`: the same app is routinely opened as `localhost`,
 * `127.0.0.1` or a LAN address, and those must all work. `APP_ORIGIN` is kept
 * as an extra allowance for when a proxy forwards to a different host.
 */
const csrfGuard = createMiddleware().server(async ({ next, request }) => {
	if (SAFE_METHODS.has(request.method.toUpperCase())) return next();

	const rawOrigin = request.headers.get("origin");
	// No Origin header: not a browser cross-site request.
	if (!rawOrigin) return next();

	const origin = originOf(rawOrigin);
	const allowed = new Set(
		[originOf(request.url), originOf(process.env.APP_ORIGIN)].filter(
			(value): value is string => value !== null,
		),
	);
	if (!origin || !allowed.has(origin)) {
		return new Response("Cross-origin request blocked", { status: 403 });
	}
	return next();
});

const securityHeaders = createMiddleware().server(async ({ next }) => {
	const result = await next();
	const response = result.response;
	if (response instanceof Response) {
		response.headers.set("X-Content-Type-Options", "nosniff");
		response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
		response.headers.set("X-Frame-Options", "DENY");
	}
	return result;
});

export const startInstance = createStart(() => ({
	requestMiddleware: [securityHeaders, csrfGuard],
}));
