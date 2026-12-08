import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";

import {
	Badge,
	Button,
	Card,
	CardHeader,
	DataTable,
	EmptyState,
} from "@/components/ui";
import { listAccountJobsFn } from "@/functions/jobs.functions";
import { jobTypeText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useNow } from "@/lib/now-react";
import { useTimeZone } from "@/lib/timezone-react";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/utils";

const JOB_PAGE_SIZE = 4;
const ACTIVE_JOB_STATUSES = new Set([
	"queued",
	"running",
	"awaiting_code",
	"security_check",
]);

type JobsPage = Awaited<ReturnType<typeof listAccountJobsFn>>;
type JobRow = JobsPage["jobs"][number];

function formatResult(result: JobRow["result"]): string | null {
	if (!result || Object.keys(result).length === 0) return null;
	try {
		return JSON.stringify(result, null, 2);
	} catch {
		return String(result);
	}
}

interface RecentJobsCardProps {
	accountId: string;
	initial: JobsPage;
	onCancel: (jobId: string) => void;
	cancelingJobId: string | null;
	mutationPending: boolean;
}

/**
 * The account page's "Recent jobs" card.
 *
 * Pagination is local state: changing the page only fetches and re-renders
 * this card. The route loader still supplies the first page (and the active
 * jobs used by the page-level banners), and refreshes here are picked up
 * without resetting the page the user is browsing.
 */
export function RecentJobsCard({
	accountId,
	initial,
	onCancel,
	cancelingJobId,
	mutationPending,
}: RecentJobsCardProps) {
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const now = useNow();
	const listJobs = useServerFn(listAccountJobsFn);

	const [data, setData] = useState<JobsPage>(initial);
	const [page, setPageState] = useState(initial.page);
	const [loading, setLoading] = useState(false);
	const pageRef = useRef(initial.page);
	const requestRef = useRef(0);

	const applyPage = useCallback((nextPage: number) => {
		pageRef.current = nextPage;
		setPageState(nextPage);
	}, []);

	const fetchPage = useCallback(
		async (targetPage: number) => {
			const requestId = ++requestRef.current;
			setLoading(true);
			try {
				const next = await listJobs({
					data: {
						accountId,
						jobPage: targetPage,
						jobPageSize: JOB_PAGE_SIZE,
					},
				});
				if (requestId !== requestRef.current) return;
				setData(next);
				applyPage(next.page);
			} catch {
				// Keep the current page visible when a refresh fails; the live
				// poll will try again.
			} finally {
				if (requestId === requestRef.current) setLoading(false);
			}
		},
		[accountId, applyPage, listJobs],
	);

	useEffect(() => {
		// A loader refresh (live status poll, cancel, settings save) brings a
		// fresh `initial`. Page 1 can use it directly; deeper pages re-fetch
		// the page the user is currently on instead of jumping back to 1.
		if (pageRef.current === 1) {
			requestRef.current += 1;
			setData(initial);
			applyPage(1);
			setLoading(false);
			return;
		}
		void fetchPage(pageRef.current);
	}, [initial, fetchPage, applyPage]);

	const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

	const goToPage = (nextPage: number) => {
		const clamped = Math.min(Math.max(nextPage, 1), totalPages);
		if (clamped === page || loading) return;
		void fetchPage(clamped);
	};

	return (
		<Card>
			<CardHeader
				title={t({ fa: "کارهای اخیر", en: "Recent jobs" })}
				description={t({
					fa: "جزئیات کامل هر کار، از جمله خطاها و نتیجه‌ها.",
					en: "Full details for every job, including errors and results.",
				})}
			/>
			<DataTable
				rows={data.jobs}
				getRowKey={(job) => job.id}
				empty={
					<EmptyState title={t({ fa: "هنوز کاری نیست", en: "No jobs yet" })} />
				}
				columns={[
					{
						key: "type",
						header: t({ fa: "نوع", en: "Type" }),
						render: (job) => (
							<Stack spacing={0.5}>
								<Typography variant="body2" sx={{ fontWeight: 600 }}>
									{t(jobTypeText(job.type))}
								</Typography>
								<Typography variant="caption" color="text.secondary" dir="ltr">
									{job.id}
								</Typography>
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
						width: 150,
						render: (job) => (
							<Stack spacing={0.5} sx={{ minWidth: 110 }}>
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
						render: (job) => (
							<Typography variant="body2">
								{job.attempts}/{job.maxAttempts}
							</Typography>
						),
					},
					{
						key: "timing",
						header: t({ fa: "زمان‌بندی", en: "Timing" }),
						render: (job) => (
							<Stack spacing={0.25}>
								<Typography variant="caption" color="text.secondary">
									{t(
										{ fa: "ایجاد: {date}", en: "Created: {date}" },
										{
											date: formatDateTime(job.createdAt, lang, timeZone),
										},
									)}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{t(
										{ fa: "شروع: {date}", en: "Started: {date}" },
										{
											date: job.startedAt
												? formatDateTime(job.startedAt, lang, timeZone)
												: "—",
										},
									)}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{t(
										{ fa: "پایان: {date}", en: "Finished: {date}" },
										{
											date: job.finishedAt
												? formatDateTime(job.finishedAt, lang, timeZone)
												: "—",
										},
									)}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									{relativeTime(job.createdAt, lang, now)}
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
						key: "error",
						header: t({ fa: "خطا / نتیجه", en: "Error / result" }),
						render: (job) => {
							const result = formatResult(job.result);
							return (
								<Stack spacing={0.75} sx={{ maxWidth: 340 }}>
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
									{result ? (
										<Typography
											variant="caption"
											component="pre"
											sx={{
												color: "text.secondary",
												whiteSpace: "pre-wrap",
												wordBreak: "break-word",
												fontFamily: "monospace",
											}}
										>
											{result}
										</Typography>
									) : null}
									{!job.error && !result ? (
										<Typography variant="caption" color="text.secondary">
											—
										</Typography>
									) : null}
								</Stack>
							);
						},
					},
					{
						key: "actions",
						header: t({ fa: "اقدام", en: "Action" }),
						width: 110,
						render: (job) =>
							ACTIVE_JOB_STATUSES.has(job.status) ? (
								<Button
									size="sm"
									variant="danger"
									loading={cancelingJobId === job.id}
									disabled={mutationPending && cancelingJobId !== job.id}
									onClick={() => onCancel(job.id)}
								>
									{t({ fa: "لغو", en: "Cancel" })}
								</Button>
							) : (
								<Typography variant="caption" color="text.secondary">
									—
								</Typography>
							),
					},
				]}
			/>
			{data.total > data.pageSize ? (
				<Stack
					direction="row"
					spacing={1.5}
					sx={{
						alignItems: "center",
						justifyContent: "space-between",
						px: 2,
						py: 1.5,
						borderTop: 1,
						borderColor: "divider",
					}}
				>
					<Button
						size="sm"
						variant="outline"
						disabled={page <= 1 || loading}
						onClick={() => goToPage(page - 1)}
					>
						{t({ fa: "قبلی", en: "Previous" })}
					</Button>
					<Typography variant="caption" color="text.secondary">
						{t(
							{
								fa: "صفحه {page} از {total} — {count} کار",
								en: "Page {page} of {total} — {count} jobs",
							},
							{
								page,
								total: totalPages,
								count: formatNumber(data.total),
							},
						)}
					</Typography>
					<Button
						size="sm"
						variant="outline"
						disabled={page >= totalPages || loading}
						onClick={() => goToPage(page + 1)}
					>
						{t({ fa: "بعدی", en: "Next" })}
					</Button>
				</Stack>
			) : null}
		</Card>
	);
}
