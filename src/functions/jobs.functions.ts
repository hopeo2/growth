import { createServerFn } from "@tanstack/react-start";

import { authMiddleware } from "@/lib/auth-middleware";
import {
	accountIdSchema,
	enqueueJobSchema,
	jobIdSchema,
	submitVerificationCodeSchema,
} from "@/lib/schemas";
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

export const listJobsFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.handler(async ({ context }) =>
		jobService.listJobsForUser(context.profile.id),
	);

export const listAccountJobsFn = createServerFn({ method: "GET" })
	.middleware([authMiddleware])
	.validator(accountIdSchema)
	.handler(async ({ data, context }) =>
		jobService.listJobsForAccount(context.profile.id, data.accountId),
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
