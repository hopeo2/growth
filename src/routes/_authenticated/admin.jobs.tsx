import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
	Alert,
	Badge,
	Button,
	Card,
	CardHeader,
	DataTable,
	EmptyState,
	PageHeader,
	PageStack,
} from "@/components/ui";
import { forceJobActionFn, listAllJobsFn } from "@/functions/admin.functions";
import { jobTypeText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useNow } from "@/lib/now-react";
import { useTimeZone } from "@/lib/timezone-react";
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
	const { timeZone } = useTimeZone();
	const now = useNow();

	return (
		<PageStack>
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
				<DataTable
					rows={jobs}
					getRowKey={(job) => job.id}
					empty={
						<EmptyState
							title={t({ fa: "صف خالی است", en: "Queue is empty" })}
							description={t({
								fa: "کارها زمانی ظاهر می‌شوند که کاربران اجرا را در صف بگذارند یا زمان‌بند فعال شود.",
								en: "Jobs appear when users enqueue runs or the scheduler fires.",
							})}
						/>
					}
					columns={[
						{
							key: "type",
							header: t({ fa: "نوع", en: "Type" }),
							render: (job) => (
								<Stack spacing={0.5} sx={{ maxWidth: 260 }}>
									<Typography variant="body2" sx={{ fontWeight: 600 }}>
										{t(jobTypeText(job.type))}
									</Typography>
									<Typography
										variant="caption"
										color="text.secondary"
										dir="ltr"
									>
										{job.id}
									</Typography>
									{job.error ? (
										<Typography
											variant="caption"
											component="pre"
											sx={{
												color: "error.main",
												whiteSpace: "pre-wrap",
												wordBreak: "break-word",
												fontFamily: "monospace",
											}}
										>
											{job.error}
										</Typography>
									) : null}
								</Stack>
							),
						},
						{
							key: "status",
							header: t({ fa: "وضعیت", en: "Status" }),
							render: (job) => (
								<Badge variant={job.status}>{t(statusText(job.status))}</Badge>
							),
						},
						{
							key: "progress",
							header: t({ fa: "پیشرفت", en: "Progress" }),
							width: 130,
							render: (job) => (
								<Stack spacing={0.5} sx={{ minWidth: 100 }}>
									<LinearProgress
										variant={
											(job.status === "running" || job.status === "queued") &&
											job.progress === 0
												? "indeterminate"
												: "determinate"
										}
										value={job.progress}
										color={
											job.status === "failed"
												? "error"
												: job.status === "succeeded"
													? "success"
													: "primary"
										}
									/>
									<Typography variant="caption" color="text.secondary">
										{job.progress}%
									</Typography>
								</Stack>
							),
						},
						{
							key: "attempts",
							header: t({ fa: "تلاش‌ها", en: "Attempts" }),
							render: (job) => `${job.attempts}/${job.maxAttempts}`,
						},
						{
							key: "created",
							header: t({ fa: "ایجاد", en: "Created" }),
							render: (job) => (
								<Stack spacing={0.25}>
									<Typography variant="body2" color="text.secondary">
										{relativeTime(job.createdAt, lang, now)}
									</Typography>
									<Typography variant="caption" color="text.secondary">
										{formatDateTime(job.createdAt, lang, timeZone)}
									</Typography>
								</Stack>
							),
						},
						{
							key: "worker",
							header: t({ fa: "ورکر", en: "Worker" }),
							render: (job) => (
								<Typography variant="caption" color="text.secondary">
									{job.lockedBy ?? "—"}
								</Typography>
							),
						},
						{
							key: "actions",
							header: t({ fa: "اقدامات", en: "Actions" }),
							align: "right",
							render: (job) => (
								<Stack
									direction="row"
									spacing={1}
									sx={{ justifyContent: "flex-end" }}
								>
									<Button
										size="sm"
										variant="outline"
										// Retrying a live job would let its old
										// worker keep acting while another one
										// claims the same account.
										disabled={
											pending ||
											!["failed", "canceled", "succeeded"].includes(job.status)
										}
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
										disabled={
											pending ||
											![
												"queued",
												"running",
												"awaiting_code",
												"security_check",
											].includes(job.status)
										}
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
								</Stack>
							),
						},
					]}
				/>
			</Card>
		</PageStack>
	);
}
