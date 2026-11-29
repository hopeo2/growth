import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
	Alert,
	Badge,
	Button,
	Card,
	CardHeader,
	EmptyState,
	PageHeader,
} from "@/components/ui";
import { forceJobActionFn, listAllJobsFn } from "@/functions/admin.functions";
import { jobTypeText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/jobs")({
	loader: () => listAllJobsFn(),
	component: AdminJobsPage,
});

function AdminJobsPage() {
	const jobs = Route.useLoaderData();
	const forceAction = useServerFn(forceJobActionFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();

	return (
		<div className="space-y-6">
			<PageHeader
				title={t("nav.jobs")}
				description={t({
					fa: "بررسی و مداخله در صف خودکارسازی.",
					en: "Inspect and intervene in the automation queue.",
				})}
			/>

			{error ? <Alert>{error}</Alert> : null}

			<Card>
				<CardHeader
					title={t(
						{ fa: "{count} کار", en: "{count} job(s)" },
						{ count: jobs.length },
					)}
				/>
				{jobs.length === 0 ? (
					<EmptyState
						title={t({ fa: "صف خالی است", en: "Queue is empty" })}
						description={t({
							fa: "کارها زمانی ظاهر می‌شوند که کاربران اجرا را در صف بگذارند یا زمان‌بند فعال شود.",
							en: "Jobs appear when users enqueue runs or the scheduler fires.",
						})}
					/>
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead>
								<tr className="border-b border-zinc-100 text-start text-xs uppercase text-zinc-400">
									<th className="px-5 py-3 font-medium">
										{t({ fa: "نوع", en: "Type" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "وضعیت", en: "Status" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "پیشرفت", en: "Progress" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "تلاش‌ها", en: "Attempts" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "ایجاد", en: "Created" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "ورکر", en: "Worker" })}
									</th>
									<th className="px-5 py-3 text-end font-medium">
										{t({ fa: "اقدامات", en: "Actions" })}
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-zinc-100">
								{jobs.map((job) => (
									<tr key={job.id}>
										<td className="px-5 py-3 text-zinc-800">
											{t(jobTypeText(job.type))}
											{job.error ? (
												<p className="max-w-xs truncate text-xs text-red-600">
													{job.error}
												</p>
											) : null}
										</td>
										<td className="px-5 py-3">
											<Badge variant={job.status}>
												{t(statusText(job.status))}
											</Badge>
										</td>
										<td className="px-5 py-3 text-zinc-600">{job.progress}%</td>
										<td className="px-5 py-3 text-zinc-600">
											{job.attempts}/{job.maxAttempts}
										</td>
										<td className="px-5 py-3 text-zinc-500">
											{relativeTime(job.createdAt, lang)}
											<span className="block text-xs text-zinc-400">
												{formatDateTime(job.createdAt, lang)}
											</span>
										</td>
										<td className="px-5 py-3 text-zinc-500">
											{job.lockedBy ?? "—"}
										</td>
										<td className="px-5 py-3">
											<div className="flex justify-end gap-2">
												<Button
													size="sm"
													variant="outline"
													disabled={pending}
													onClick={() =>
														run(() =>
															forceAction({
																data: { jobId: job.id, action: "retry" },
															}),
														)
													}
												>
													{t("common.retry")}
												</Button>
												<Button
													size="sm"
													variant="ghost"
													disabled={pending}
													onClick={() =>
														run(() =>
															forceAction({
																data: { jobId: job.id, action: "cancel" },
															}),
														)
													}
												>
													{t("common.cancel")}
												</Button>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Card>
		</div>
	);
}
