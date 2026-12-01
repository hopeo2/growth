import Box from "@mui/material/Box";
import LinearProgress from "@mui/material/LinearProgress";
import Stack from "@mui/material/Stack";
import type { SxProps, Theme } from "@mui/material/styles";
import { useTheme } from "@mui/material/styles";
import Typography from "@mui/material/Typography";

import { useI18n } from "@/lib/i18n-react";

export interface SeriesDef {
	key: string;
	label: string;
	color: string;
}

type Point = { label: string } & Record<string, number | string>;

const VIEW_WIDTH = 760;

/**
 * Dependency-free responsive line chart. Renders as inline SVG so it works
 * during SSR and needs no charting library.
 */
export function TrendChart({
	data,
	series,
	height = 240,
	sx,
}: {
	data: Point[];
	series: SeriesDef[];
	height?: number;
	sx?: SxProps<Theme>;
}) {
	const { t } = useI18n();
	const theme = useTheme();
	const dark = theme.palette.mode === "dark";
	const gridColor = dark ? "#262633" : "#f1f5f9";
	const labelColor = dark ? "#71717a" : "#a1a1aa";
	const padding = { top: 16, right: 18, bottom: 30, left: 40 };
	const innerWidth = VIEW_WIDTH - padding.left - padding.right;
	const innerHeight = height - padding.top - padding.bottom;

	const max = Math.max(
		1,
		...data.flatMap((point) =>
			series.map((definition) => Number(point[definition.key]) || 0),
		),
	);

	const xFor = (index: number) =>
		padding.left +
		(data.length <= 1
			? innerWidth / 2
			: (index / (data.length - 1)) * innerWidth);
	const yFor = (value: number) =>
		padding.top + innerHeight - (value / max) * innerHeight;

	const gridLines = [0, 0.25, 0.5, 0.75, 1];
	const labelStep = Math.max(1, Math.ceil(data.length / 7));

	return (
		<Box sx={sx}>
			<Box
				component="svg"
				viewBox={`0 0 ${VIEW_WIDTH} ${height}`}
				role="img"
				aria-label={t({ fa: "نمودار روند", en: "Trend chart" })}
				sx={{ display: "block", width: "100%", height: "auto" }}
			>
				{gridLines.map((ratio) => {
					const y = padding.top + innerHeight * ratio;
					const value = Math.round(max * (1 - ratio));
					return (
						<g key={ratio}>
							<line
								x1={padding.left}
								x2={VIEW_WIDTH - padding.right}
								y1={y}
								y2={y}
								stroke={gridColor}
								strokeWidth={1}
							/>
							<text
								x={padding.left - 8}
								y={y + 3}
								textAnchor="end"
								fill={labelColor}
								fontSize={10}
							>
								{value}
							</text>
						</g>
					);
				})}

				{series.map((definition) => {
					const path = data
						.map((point, index) => {
							const value = Number(point[definition.key]) || 0;
							return `${index === 0 ? "M" : "L"} ${xFor(index).toFixed(1)} ${yFor(value).toFixed(1)}`;
						})
						.join(" ");
					return (
						<path
							key={definition.key}
							d={path}
							fill="none"
							stroke={definition.color}
							strokeWidth={2}
							strokeLinejoin="round"
							strokeLinecap="round"
						/>
					);
				})}

				{series.map((definition) =>
					data.map((point, index) => {
						const value = Number(point[definition.key]) || 0;
						if (value === 0) return null;
						return (
							<circle
								key={`${definition.key}-${point.label}`}
								cx={xFor(index)}
								cy={yFor(value)}
								r={2.2}
								fill={definition.color}
							/>
						);
					}),
				)}

				{data.map((point, index) =>
					index % labelStep === 0 ? (
						<text
							key={point.label}
							x={xFor(index)}
							y={height - 10}
							textAnchor="middle"
							fill={labelColor}
							fontSize={10}
						>
							{point.label}
						</text>
					) : null,
				)}
			</Box>

			<Stack
				direction="row"
				spacing={2}
				sx={{ mt: 1, flexWrap: "wrap", alignItems: "center" }}
			>
				{series.map((definition) => (
					<Stack
						key={definition.key}
						direction="row"
						spacing={0.75}
						sx={{ alignItems: "center" }}
					>
						<Box
							sx={{
								width: 10,
								height: 10,
								borderRadius: "50%",
								bgcolor: definition.color,
							}}
						/>
						<Typography variant="caption" color="text.secondary">
							{definition.label}
						</Typography>
					</Stack>
				))}
			</Stack>
		</Box>
	);
}

/** Horizontal bar breakdown, e.g. actions by type. */
export function BarBreakdown({
	data,
}: {
	data: Array<{ label: string; value: number; color: string }>;
}) {
	const { t } = useI18n();
	const max = Math.max(1, ...data.map((entry) => entry.value));
	return (
		<Stack spacing={1.75}>
			{data.map((entry) => (
				<Box key={entry.label}>
					<Stack
						direction="row"
						sx={{
							justifyContent: "space-between",
							alignItems: "center",
							mb: 0.5,
						}}
					>
						<Typography variant="caption" sx={{ fontWeight: 600 }}>
							{entry.label}
						</Typography>
						<Typography variant="caption" color="text.secondary">
							{entry.value}
						</Typography>
					</Stack>
					<LinearProgress
						variant="determinate"
						value={Math.max(2, (entry.value / max) * 100)}
						sx={{
							height: 8,
							bgcolor: "action.hover",
							"& .MuiLinearProgress-bar": { backgroundColor: entry.color },
						}}
					/>
				</Box>
			))}
			{data.length === 0 ? (
				<Typography variant="caption" color="text.secondary">
					{t({
						fa: "هنوز فعالیتی ثبت نشده است.",
						en: "No activity recorded yet.",
					})}
				</Typography>
			) : null}
		</Stack>
	);
}

/** Tiny inline trend line for stat cards. */
export function Sparkline({
	values,
	color = "#4f46e5",
	sx,
}: {
	values: number[];
	color?: string;
	sx?: SxProps<Theme>;
}) {
	const width = 120;
	const height = 32;
	const max = Math.max(1, ...values);
	const points = values.map((value, index) => {
		const x =
			values.length <= 1 ? width / 2 : (index / (values.length - 1)) * width;
		const y = height - (value / max) * height;
		return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
	});
	return (
		<Box
			component="svg"
			viewBox={`0 0 ${width} ${height}`}
			aria-hidden="true"
			sx={{ width: 112, height: 32, ...sx }}
		>
			<path
				d={points.join(" ")}
				fill="none"
				stroke={color}
				strokeWidth={2}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</Box>
	);
}
