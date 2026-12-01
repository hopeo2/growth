import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import LinearProgress from "@mui/material/LinearProgress";
import Skeleton from "@mui/material/Skeleton";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

import { useI18n } from "@/lib/i18n-react";

/**
 * Full-page loading state used by route transitions and suspense boundaries.
 * The pulsing rings and soft card skeleton make a loader feel intentional
 * rather than a blank screen.
 */
export function PageLoader({
	label,
	compact = false,
}: {
	label?: string;
	compact?: boolean;
}) {
	const { t } = useI18n();
	const text =
		label ?? t({ fa: "در حال آماده‌سازی…", en: "Preparing your workspace…" });

	if (compact) {
		return (
			<Stack
				direction="row"
				spacing={1.5}
				sx={{ alignItems: "center", justifyContent: "center", py: 6 }}
			>
				<CircularProgress size={20} thickness={5} />
				<Typography variant="body2" color="text.secondary">
					{text}
				</Typography>
			</Stack>
		);
	}

	return (
		<Box
			sx={{
				minHeight: "62vh",
				display: "grid",
				placeItems: "center",
				px: 3,
			}}
		>
			<Stack
				spacing={3}
				sx={{ alignItems: "center", width: "100%", maxWidth: 420 }}
			>
				<Box sx={{ position: "relative", display: "inline-flex" }}>
					<CircularProgress
						variant="determinate"
						value={100}
						size={68}
						thickness={2}
						sx={{ color: "rgba(79, 70, 229, 0.14)" }}
					/>
					<CircularProgress
						size={68}
						thickness={4}
						sx={{
							position: "absolute",
							inset: 0,
							animationDuration: "1.2s",
						}}
					/>
					<Box
						sx={{
							position: "absolute",
							inset: 0,
							display: "grid",
							placeItems: "center",
						}}
					>
						<Box
							sx={{
								width: 22,
								height: 22,
								borderRadius: "50%",
								background: "linear-gradient(135deg, #4f46e5 0%, #8b5cf6 100%)",
								boxShadow: "0 0 0 6px rgba(79, 70, 229, 0.10)",
							}}
						/>
					</Box>
				</Box>
				<Stack spacing={0.75} sx={{ alignItems: "center", width: "100%" }}>
					<Typography variant="subtitle1">{text}</Typography>
					<Typography variant="body2" color="text.secondary">
						{t({
							fa: "این معمولاً کمتر از یک ثانیه طول می‌کشد.",
							en: "This usually takes less than a second.",
						})}
					</Typography>
					<Box sx={{ width: "100%", pt: 1.5 }}>
						<LinearProgress
							sx={{
								height: 6,
								borderRadius: 999,
								backgroundColor: "rgba(79, 70, 229, 0.10)",
							}}
						/>
					</Box>
				</Stack>
				<Stack spacing={1} sx={{ width: "100%", pt: 1 }}>
					<Skeleton variant="rounded" height={64} />
					<Skeleton variant="rounded" height={64} />
				</Stack>
			</Stack>
		</Box>
	);
}

/** A compact spinner with a label, useful inside cards and lists. */
export function InlineLoader({ label }: { label?: string }) {
	const { t } = useI18n();
	return (
		<Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
			<CircularProgress size={16} thickness={5} />
			<Typography variant="body2" color="text.secondary">
				{label ?? t({ fa: "در حال بارگذاری…", en: "Loading…" })}
			</Typography>
		</Stack>
	);
}

/**
 * Job progress with a readable label. Running jobs use an indeterminate bar
 * until the worker reports a real percentage, then switch to determinate.
 */
export function JobProgress({
	progress,
	status,
	label,
}: {
	progress: number;
	status?: string | null;
	label?: string;
}) {
	const { t } = useI18n();
	const indeterminate = status === "queued" || status === "running";
	const value = Math.max(0, Math.min(100, progress));

	return (
		<Stack spacing={0.75}>
			<Stack
				direction="row"
				spacing={2}
				sx={{ justifyContent: "space-between" }}
			>
				<Typography variant="caption" color="text.secondary">
					{label ?? t({ fa: "پیشرفت کار", en: "Job progress" })}
				</Typography>
				<Typography variant="caption" color="text.secondary">
					{indeterminate && value === 0 ? "…" : `${value}%`}
				</Typography>
			</Stack>
			<LinearProgress
				variant={indeterminate && value === 0 ? "indeterminate" : "determinate"}
				value={value}
				color={
					status === "failed"
						? "error"
						: status === "succeeded"
							? "success"
							: "primary"
				}
			/>
		</Stack>
	);
}
