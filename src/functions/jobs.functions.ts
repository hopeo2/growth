import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { authMiddleware } from "@/lib/auth-middleware";
import {
	accountIdSchema,
	browserInputSchema,
	enqueueJobSchema,
	jobIdSchema,
	submitVerificationCodeSchema,
} from "@/lib/schemas";
import * as browserView from "@/server/browser-view.server";
import * as jobService from "@/server/jobs.server";
import * as workerService from "@/server/workers.server";

export const enqueueJobFn = createServerFn({ method: "POST" })
	.middleware([authMiddleware])
	.validator(enqueueJobSchema)
	.handler(async ({ data, context }) => {
		const job = await jobService.enqueueJob(
			context.profile.id,
			data.accountId,
			data.type,
			{ priority: data.type === "growth_run" ? 0 : 10 },
		);
		return { jobId: job.id };
	});

/** Retry a parked verification with a fresh visible login check. */
export const retryVerificationFn = createServerFn({ method: "POST" })
	.middleware([authMiddleware])
	.validator(accountIdSchema)
	.handler(async ({ data, context }) =>
		jobService.retryVerification(context.profile.id, data.accountId),
	);

export const listJobsFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.handler(async ({ context }) =>
		jobService.listJobsForUser(context.profile.id),
	);

/** Screenshot and instructions for a parked security check. */
export const getJobChallengeFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.validator(jobIdSchema)
	.handler(async ({ data, context }) =>
		jobService.getJobChallenge(context.profile.id, data.jobId),
	);

/**
 * Latest frame of the worker's live browser while it waits for a human check.
 * Returns null once the worker has finished or stopped streaming, which the
 * card uses to fall back to the parked-check instructions.
 */
export const getBrowserFrameFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.validator(jobIdSchema)
	.handler(async ({ data, context }) => {
		const job = await jobService.getJobForUser(context.profile.id, data.jobId);
		if (!job || job.status !== "running") return null;
		return browserView.getBrowserFrame(job.id);
	});

/** Forward a click/keystroke to the worker's real Firefox window. */
export const sendBrowserInputFn = createServerFn({ method: "POST" })
	.middleware([authMiddleware])
	.validator(browserInputSchema)
	.handler(async ({ data, context }) => {
		const job = await jobService.getJobForUser(context.profile.id, data.jobId);
		if (!job || job.status !== "running") return { ok: false };
		browserView.queueBrowserInput(job.id, data.events);
		return { ok: true };
	});

const accountJobsQuerySchema = accountIdSchema.extend({
	jobPage: z.number().int().min(1).default(1),
	jobPageSize: z.number().int().min(1).max(50).default(4),
});

export const listAccountJobsFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.validator(accountJobsQuerySchema)
	.handler(async ({ data, context }) =>
		jobService.listJobsForAccount(context.profile.id, data.accountId, {
			page: data.jobPage,
			pageSize: data.jobPageSize,
		}),
	);

/**
 * Whether any automation worker is currently polling. Queued jobs cannot move
 * without one, so the UI uses this to explain why nothing is running.
 */
export const getWorkerPresenceFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.handler(async () => workerService.getWorkerPresence());

export const cancelJobFn = createServerFn({ method: "POST" })
	.middleware([authMiddleware])
	.validator(jobIdSchema)
	.handler(async ({ data, context }) => {
		await jobService.cancelJob(context.profile.id, data.jobId);
		return { ok: true };
	});

/** Cancel every active job for an account (used when pausing it). */
export const cancelAccountJobsFn = createServerFn({ method: "POST" })
	.middleware([authMiddleware])
	.validator(accountIdSchema)
	.handler(async ({ data, context }) => {
		const canceled = await jobService.cancelActiveJobsForAccount(
			context.profile.id,
			data.accountId,
		);
		return { canceled };
	});

/** Send a code the user received from Instagram to the waiting worker. */
export const submitVerificationCodeFn = createServerFn({ method: "POST" })
	.middleware([authMiddleware])
	.validator(submitVerificationCodeSchema)
	.handler(async ({ data, context }) => {
		await jobService.submitJobVerification({
			userId: context.profile.id,
			accountId: data.accountId,
			jobId: data.jobId,
			code: data.code,
		});
		return { ok: true };
	});
