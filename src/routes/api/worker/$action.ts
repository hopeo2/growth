import { createFileRoute } from "@tanstack/react-router";
import { eq } from "drizzle-orm";
import type { JsonObject } from "@/db";
import { getDb, instagramAccounts } from "@/db";
import { safeEqual } from "@/lib/crypto.server";
import { serverEnv } from "@/lib/env.server";
import * as browserView from "@/server/browser-view.server";
import * as jobsService from "@/server/jobs.server";
import * as logsService from "@/server/logs.server";
import * as statsService from "@/server/stats.server";
import * as workersService from "@/server/workers.server";

const ACTIONS = new Set([
	"like",
	"follow",
	"unfollow",
	"comment",
	"story",
	"dm",
	"login",
	"info",
	"warning",
	"error",
]);

type ActivityAction = Parameters<
	typeof logsService.ingestActivityBatch
>[3][number]["action"];

function unauthorized(): Response {
	return new Response(JSON.stringify({ error: "Unauthorized" }), {
		status: 401,
		headers: { "Content-Type": "application/json" },
	});
}

function badRequest(message: string): Response {
	return new Response(JSON.stringify({ error: message }), {
		status: 400,
		headers: { "Content-Type": "application/json" },
	});
}

function asNumber(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value))
		return Math.round(value);
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return Math.round(parsed);
	}
	return undefined;
}

function asText(value: unknown, limit: number): string | null {
	if (typeof value !== "string") return null;
	const cleaned = value.trim();
	if (!cleaned) return null;
	return cleaned.slice(0, limit);
}

/** Accept only a reasonably sized image data URL from the worker. */
function asScreenshot(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
		return null;
	}
	// Keep the API response and the database row bounded. The worker already
	// downscales screenshots before sending them.
	return trimmed.length <= 2_000_000 ? trimmed : null;
}

function sanitizeStats(raw: unknown) {
	const source = (raw ?? {}) as Record<string, unknown>;
	return {
		likes: asNumber(source.likes),
		follows: asNumber(source.follows),
		unfollows: asNumber(source.unfollows),
		comments: asNumber(source.comments),
		stories: asNumber(source.stories),
		dms: asNumber(source.dms),
		errors: asNumber(source.errors),
	};
}

/**
 * Worker API. The Python automation worker authenticates with a shared bearer
 * token (`WORKER_API_TOKEN`) and drives the job lifecycle here.
 */
export const Route = createFileRoute("/api/worker/$action")({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				const header = request.headers.get("authorization") ?? "";
				const token = header.startsWith("Bearer ")
					? header.slice(7).trim()
					: "";

				let expected: string;
				try {
					expected = serverEnv.workerApiToken;
				} catch {
					return new Response(
						JSON.stringify({ error: "Worker API is not configured" }),
						{ status: 503, headers: { "Content-Type": "application/json" } },
					);
				}
				if (!token || !safeEqual(token, expected)) return unauthorized();

				const body = (await request.json().catch(() => ({}))) as Record<
					string,
					unknown
				>;
				const workerName =
					typeof body.worker === "string" && body.worker
						? body.worker
						: "worker";

				switch (params.action) {
					case "heartbeat": {
						await workersService.registerHeartbeat(
							{
								name: workerName,
								version:
									typeof body.version === "string" ? body.version : undefined,
								concurrency: asNumber(body.concurrency) ?? 1,
							},
							{
								status:
									(body.status as "online" | "idle" | "busy" | "offline") ??
									"online",
								currentJobId:
									typeof body.currentJobId === "string"
										? body.currentJobId
										: null,
							},
						);
						return Response.json({
							ok: true,
							serverTime: new Date().toISOString(),
						});
					}

					case "schedule": {
						const created = await jobsService.ensureScheduledJobs();
						const requeued = await jobsService.requeueStaleJobs();
						return Response.json({ ok: true, created, requeued });
					}

					case "claim": {
						// Recover jobs left behind by a dead worker before
						// claiming new work. The `schedule` action existed for
						// this but the Python client never called it, so a
						// crashed run stayed "running" forever.
						await jobsService.requeueStaleJobs();
						await jobsService.ensureScheduledJobs();
						const job = await jobsService.claimNextJob(workerName);
						if (!job) return Response.json({ job: null });

						const rows = await getDb()
							.select({
								id: instagramAccounts.id,
								username: instagramAccounts.username,
								proxyUrl: instagramAccounts.proxyUrl,
								credentials: instagramAccounts.credentials,
							})
							.from(instagramAccounts)
							.where(eq(instagramAccounts.id, job.accountId))
							.limit(1);

						await workersService.registerHeartbeat(
							{ name: workerName },
							{ status: "busy", currentJobId: job.id },
						);

						return Response.json({ job, account: rows[0] ?? null });
					}

					case "request-code": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");
						await jobsService.requestJobVerification(jobId);
						return Response.json({ ok: true });
					}

					case "code": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const code = await jobsService.readJobVerification(jobId);
						return Response.json({ code });
					}

					case "security-check": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const message =
							typeof body.message === "string" && body.message
								? body.message
								: "Instagram is showing a security check that the worker cannot solve.";
						const reason = asText(body.reason, 40) ?? "challenge";
						const pageUrl = asText(body.pageUrl, 1000);
						const screenshot = asScreenshot(body.screenshot);
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");
						await jobsService.markJobSecurityCheck(jobId, {
							message,
							reason,
							pageUrl,
							screenshot,
						});
						return Response.json({ ok: true });
					}

					// The worker is waiting in a visible browser for the user to
					// finish a human check. Keep the job running and tell the
					// dashboard to show an in-progress card with a spinner.
					case "verification-pending": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");
						const message =
							typeof body.message === "string" && body.message
								? body.message.slice(0, 2000)
								: "Instagram is showing a human check. Complete it in the worker's browser window.";
						const reason = asText(body.reason, 40) ?? "challenge";
						const active = await jobsService.markJobVerificationInProgress(
							jobId,
							{ message, reason },
						);
						return Response.json({ ok: true, active });
					}

					case "verification-cleared": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");
						await jobsService.clearJobVerification(jobId);
						browserView.closeBrowserView(jobId);
						return Response.json({ ok: true });
					}

					// The worker posts a screenshot of the Firefox viewport it
					// is showing for a human check. The account page renders it
					// and sends clicks/keystrokes back through the next action.
					case "browser-frame": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const image = asScreenshot(body.image);
						if (!image) return badRequest("image is required");
						const width = asNumber(body.width) ?? 0;
						const height = asNumber(body.height) ?? 0;
						if (width <= 0 || height <= 0) {
							return badRequest("width and height are required");
						}
						browserView.setBrowserFrame(jobId, {
							image,
							width,
							height,
							pageUrl: asText(body.pageUrl, 1000),
						});
						return Response.json({ ok: true });
					}

					case "browser-input": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						return Response.json({
							events: browserView.takeBrowserInput(jobId),
						});
					}

					case "browser-view-close": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						browserView.closeBrowserView(jobId);
						return Response.json({ ok: true });
					}

					case "progress": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						await jobsService.updateJobProgress(
							jobId,
							asNumber(body.progress) ?? 0,
							workerName,
						);
						return Response.json({ ok: true });
					}

					// Lets a running worker notice that the user canceled the
					// job, so it can ask InstaPy to stop at the next safe point.
					case "status": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						// If the row disappeared (the account was deleted) or was
						// pruned, the safe answer for a running worker is "stop".
						// Returning 400 here made the worker keep acting because
						// it had no way to distinguish a missing job from a
						// transient API error.
						if (!job) {
							return Response.json({ status: "canceled", missing: true });
						}
						// The worker polls status every 3s while a run is
						// executing, so use it as the busy heartbeat. Without
						// this a long run looked dead after 30 minutes and
						// could be requeued while it was still acting.
						await workersService.registerHeartbeat(
							{ name: workerName },
							{ status: "busy", currentJobId: jobId },
						);
						return Response.json({ status: job.status });
					}

					case "events": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");

						// Keep the newest events when a (misbehaving) client
						// sends more than we accept; dropping the tail would
						// hide the actions that just happened.
						const rawEvents = Array.isArray(body.events)
							? body.events.slice(-500)
							: [];
						const events = rawEvents
							.map((entry) => {
								const item = (entry ?? {}) as Record<string, unknown>;
								const action = String(item.action ?? "info");
								if (!ACTIONS.has(action)) return null;
								return {
									action: action as ActivityAction,
									target: typeof item.target === "string" ? item.target : null,
									message:
										typeof item.message === "string" ? item.message : null,
									detail:
										item.detail && typeof item.detail === "object"
											? (item.detail as JsonObject)
											: null,
								};
							})
							.filter(
								(entry): entry is NonNullable<typeof entry> => entry !== null,
							);

						const inserted = await logsService.ingestActivityBatch(
							job.userId,
							job.accountId,
							job.id,
							events,
						);
						return Response.json({ ok: true, inserted });
					}

					case "complete": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");

						const rawReport = (body.report ?? {}) as Record<string, unknown>;
						await statsService.applyJobSuccess(
							job,
							{
								stats: sanitizeStats(rawReport.stats),
								followers: asNumber(rawReport.followers),
								following: asNumber(rawReport.following),
								posts: asNumber(rawReport.posts),
								profileFetched: rawReport.profileFetched === true,
								fullName: asText(rawReport.fullName, 200),
								bio: asText(rawReport.bio, 2000),
								profilePicUrl: asText(rawReport.profilePicUrl, 2000),
								result:
									rawReport.result && typeof rawReport.result === "object"
										? (rawReport.result as JsonObject)
										: {},
							},
							workerName,
						);
						await workersService.registerHeartbeat(
							{ name: workerName },
							{ status: "idle", currentJobId: null },
						);
						return Response.json({ ok: true });
					}

					case "fail": {
						const jobId = typeof body.jobId === "string" ? body.jobId : "";
						if (!jobId) return badRequest("jobId is required");
						const job = await jobsService.getJobById(jobId);
						if (!job) return badRequest("Unknown job");

						const message =
							typeof body.error === "string" && body.error
								? body.error
								: "Worker reported an unknown error";
						const outcome = await statsService.applyJobFailure(
							job,
							message,
							workerName,
						);
						await workersService.registerHeartbeat(
							{ name: workerName },
							{ status: "idle", currentJobId: null },
						);
						return Response.json({ ok: true, outcome });
					}

					default:
						return new Response(JSON.stringify({ error: "Unknown action" }), {
							status: 404,
							headers: { "Content-Type": "application/json" },
						});
				}
			},
		},
	},
});
