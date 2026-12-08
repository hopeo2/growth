import InboxOutlined from "@mui/icons-material/InboxOutlined";
import AlertMui from "@mui/material/Alert";
import Box from "@mui/material/Box";
import ButtonMui from "@mui/material/Button";
import CardMui from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import CheckboxMui from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import NativeSelect from "@mui/material/NativeSelect";
import OutlinedInput from "@mui/material/OutlinedInput";
import Stack from "@mui/material/Stack";
import type { SxProps, Theme } from "@mui/material/styles";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import type {
	ButtonHTMLAttributes,
	ChangeEventHandler,
	ReactNode,
} from "react";

import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */

export function Card({
	children,
	className,
	sx,
}: {
	children: ReactNode;
	className?: string;
	sx?: SxProps<Theme>;
}) {
	return (
		<CardMui className={className} sx={sx}>
			{children}
		</CardMui>
	);
}

export function CardHeader({
	title,
	description,
	action,
	className,
}: {
	title: ReactNode;
	description?: ReactNode;
	action?: ReactNode;
	className?: string;
}) {
	return (
		<Stack
			direction={{ xs: "column", sm: "row" }}
			spacing={1.5}
			className={className}
			sx={{
				alignItems: { xs: "flex-start", sm: "center" },
				justifyContent: "space-between",
				px: 2.5,
				py: 2,
				borderBottom: 1,
				borderColor: "divider",
			}}
		>
			<Box sx={{ minWidth: 0 }}>
				<Typography variant="subtitle1" component="h2">
					{title}
				</Typography>
				{description ? (
					<Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
						{description}
					</Typography>
				) : null}
			</Box>
			{action ? <Box sx={{ flexShrink: 0 }}>{action}</Box> : null}
		</Stack>
	);
}

export function CardBody({
	children,
	className,
	sx,
}: {
	children: ReactNode;
	className?: string;
	sx?: SxProps<Theme>;
}) {
	return (
		<CardContent
			className={className}
			sx={[
				{ p: 2.5, "&:last-child": { pb: 2.5 } },
				...(Array.isArray(sx) ? sx : [sx]),
			]}
		>
			{children}
		</CardContent>
	);
}

/* ------------------------------------------------------------------ */
/* Button                                                              */
/* ------------------------------------------------------------------ */

type ButtonVariant =
	| "primary"
	| "secondary"
	| "outline"
	| "ghost"
	| "danger"
	| "success";

export function Button({
	variant = "primary",
	size = "md",
	loading = false,
	className,
	children,
	disabled,
	startIcon,
	sx,
	...props
}: {
	variant?: ButtonVariant;
	size?: "sm" | "md" | "lg";
	loading?: boolean;
	children: ReactNode;
	startIcon?: ReactNode;
	sx?: SxProps<Theme>;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "color">) {
	const muiSize = size === "sm" ? "small" : size === "lg" ? "large" : "medium";
	const color =
		variant === "danger"
			? "error"
			: variant === "success"
				? "success"
				: variant === "secondary"
					? "secondary"
					: "primary";
	const muiVariant =
		variant === "outline"
			? "outlined"
			: variant === "ghost"
				? "text"
				: "contained";

	return (
		<ButtonMui
			{...props}
			disabled={disabled || loading}
			color={color}
			variant={muiVariant}
			size={muiSize}
			className={className}
			sx={sx}
			startIcon={
				loading ? (
					<CircularProgress size={16} thickness={5} color="inherit" />
				) : (
					startIcon
				)
			}
		>
			{children}
		</ButtonMui>
	);
}

/* ------------------------------------------------------------------ */
/* Form fields                                                         */
/* ------------------------------------------------------------------ */

export function Field({
	label,
	hint,
	error,
	children,
	className,
}: {
	label: ReactNode;
	hint?: ReactNode;
	error?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<Box component="label" className={className} sx={{ display: "block" }}>
			<Typography
				component="span"
				variant="caption"
				sx={{
					display: "block",
					mb: 0.75,
					fontWeight: 650,
					color: "text.secondary",
				}}
			>
				{label}
			</Typography>
			{children}
			{hint ? <FormHelperText sx={{ mx: 0 }}>{hint}</FormHelperText> : null}
			{error ? (
				<FormHelperText error sx={{ mx: 0 }}>
					{error}
				</FormHelperText>
			) : null}
		</Box>
	);
}

type InputProps = {
	className?: string;
	sx?: SxProps<Theme>;
	id?: string;
	name?: string;
	type?: "text" | "email" | "password" | "number" | "tel" | "url" | "search";
	value?: string | number | readonly string[];
	defaultValue?: string | number | readonly string[];
	onChange?: ChangeEventHandler<HTMLInputElement>;
	placeholder?: string;
	required?: boolean;
	disabled?: boolean;
	readOnly?: boolean;
	dir?: "ltr" | "rtl" | "auto";
	autoComplete?: string;
	inputMode?:
		| "none"
		| "text"
		| "tel"
		| "url"
		| "email"
		| "numeric"
		| "decimal"
		| "search";
	minLength?: number;
	min?: string | number;
	max?: string | number;
	step?: string | number;
	autoFocus?: boolean;
	"aria-label"?: string;
};

export function Input({
	className,
	inputMode,
	autoComplete,
	minLength,
	min,
	max,
	step,
	dir,
	sx,
	...props
}: InputProps) {
	return (
		<OutlinedInput
			{...props}
			dir={dir}
			size="small"
			fullWidth
			className={className}
			inputProps={{
				inputMode,
				autoComplete,
				minLength,
				min,
				max,
				step,
				dir,
			}}
			sx={[{ fontSize: 14 }, ...(Array.isArray(sx) ? sx : [sx])]}
		/>
	);
}

type TextareaProps = {
	className?: string;
	sx?: SxProps<Theme>;
	id?: string;
	name?: string;
	value?: string | number | readonly string[];
	defaultValue?: string | number | readonly string[];
	onChange?: ChangeEventHandler<HTMLTextAreaElement>;
	placeholder?: string;
	required?: boolean;
	disabled?: boolean;
	readOnly?: boolean;
	dir?: "ltr" | "rtl" | "auto";
	rows?: number;
	"aria-label"?: string;
};

export function Textarea({ className, dir, sx, ...props }: TextareaProps) {
	return (
		<OutlinedInput
			{...props}
			multiline
			minRows={4}
			fullWidth
			className={className}
			dir={dir}
			inputProps={{ dir }}
			sx={[{ fontSize: 14 }, ...(Array.isArray(sx) ? sx : [sx])]}
		/>
	);
}

type SelectProps = {
	className?: string;
	sx?: SxProps<Theme>;
	id?: string;
	name?: string;
	value?: string | number | readonly string[];
	defaultValue?: string | number | readonly string[];
	onChange?: ChangeEventHandler<HTMLSelectElement>;
	required?: boolean;
	disabled?: boolean;
	dir?: "ltr" | "rtl" | "auto";
	children?: ReactNode;
	"aria-label"?: string;
};

export function Select({ className, children, sx, ...props }: SelectProps) {
	return (
		<NativeSelect
			{...props}
			className={className}
			fullWidth
			input={<OutlinedInput size="small" />}
			sx={sx}
		>
			{children}
		</NativeSelect>
	);
}

export function Checkbox({
	label,
	className,
	checked,
	onChange,
	disabled,
	name,
}: {
	label: ReactNode;
	className?: string;
	checked?: boolean;
	onChange?: ChangeEventHandler<HTMLInputElement>;
	disabled?: boolean;
	name?: string;
}) {
	return (
		<FormControlLabel
			className={className}
			control={
				<CheckboxMui
					size="small"
					checked={checked}
					onChange={onChange}
					disabled={disabled}
					name={name}
				/>
			}
			label={<Typography variant="body2">{label}</Typography>}
			sx={{ m: 0, alignItems: "flex-start" }}
		/>
	);
}

/* ------------------------------------------------------------------ */
/* Badge                                                               */
/* ------------------------------------------------------------------ */

const BADGE_COLORS: Record<
	string,
	{
		color:
			| "default"
			| "primary"
			| "secondary"
			| "error"
			| "info"
			| "success"
			| "warning";
		sx?: SxProps<Theme>;
	}
> = {
	active: { color: "success" },
	succeeded: { color: "success" },
	online: { color: "success" },
	idle: { color: "success" },
	running: { color: "info" },
	busy: { color: "info" },
	queued: { color: "warning" },
	awaiting_code: { color: "warning" },
	security_check: { color: "warning" },
	pending: { color: "warning" },
	paused: { color: "default" },
	canceled: { color: "default" },
	offline: { color: "default" },
	error: { color: "error" },
	failed: { color: "error" },
	suspended: { color: "error" },
	warning: { color: "warning" },
	verification_required: { color: "warning" },
	admin: { color: "primary" },
	like: {
		color: "secondary",
		sx: (theme: Theme) => ({
			bgcolor:
				theme.palette.mode === "dark" ? "rgba(236, 72, 153, 0.16)" : "#fce7f3",
			color: theme.palette.mode === "dark" ? "#f9a8d4" : "#9d174d",
			borderColor: theme.palette.mode === "dark" ? "#9d174d" : "#f9a8d4",
		}),
	},
	follow: { color: "primary" },
	unfollow: { color: "warning" },
	comment: { color: "info" },
	story: {
		color: "secondary",
		sx: (theme: Theme) => ({
			bgcolor:
				theme.palette.mode === "dark" ? "rgba(168, 85, 247, 0.16)" : "#f3e8ff",
			color: theme.palette.mode === "dark" ? "#d8b4fe" : "#6b21a8",
			borderColor: theme.palette.mode === "dark" ? "#6b21a8" : "#d8b4fe",
		}),
	},
	login: { color: "success" },
	info: { color: "default" },
	default: { color: "default" },
};

export function Badge({
	children,
	variant,
	className,
}: {
	children: ReactNode;
	variant?: string;
	className?: string;
}) {
	const key = variant ?? "default";
	const definition = BADGE_COLORS[key] ?? BADGE_COLORS.default;
	return (
		<Chip
			label={children}
			size="small"
			variant="outlined"
			color={definition.color}
			className={className}
			sx={definition.sx}
		/>
	);
}

/* ------------------------------------------------------------------ */
/* Stat card                                                           */
/* ------------------------------------------------------------------ */

export function StatCard({
	label,
	value,
	hint,
	icon,
	tone = "default",
}: {
	label: string;
	value: ReactNode;
	hint?: ReactNode;
	icon?: ReactNode;
	tone?: "default" | "indigo" | "emerald" | "amber" | "red";
}) {
	const tones = {
		default: {
			bg: "#f4f4f5",
			fg: "#52525b",
			darkBg: "rgba(161, 161, 170, 0.14)",
			darkFg: "#d4d4d8",
		},
		indigo: {
			bg: "#eef2ff",
			fg: "#4f46e5",
			darkBg: "rgba(129, 140, 248, 0.16)",
			darkFg: "#a5b4fc",
		},
		emerald: {
			bg: "#ecfdf5",
			fg: "#059669",
			darkBg: "rgba(52, 211, 153, 0.16)",
			darkFg: "#6ee7b7",
		},
		amber: {
			bg: "#fffbeb",
			fg: "#d97706",
			darkBg: "rgba(251, 191, 36, 0.16)",
			darkFg: "#fcd34d",
		},
		red: {
			bg: "#fef2f2",
			fg: "#dc2626",
			darkBg: "rgba(248, 113, 113, 0.16)",
			darkFg: "#fca5a5",
		},
	};
	const palette = tones[tone];

	return (
		<CardMui>
			<CardContent sx={{ p: 2.5, "&:last-child": { pb: 2.5 } }}>
				<Stack
					direction="row"
					spacing={2}
					sx={{ justifyContent: "space-between" }}
				>
					<Box sx={{ minWidth: 0 }}>
						<Typography
							variant="caption"
							sx={{
								fontWeight: 700,
								letterSpacing: "0.06em",
								textTransform: "uppercase",
								color: "text.secondary",
							}}
						>
							{label}
						</Typography>
						<Typography variant="h5" sx={{ mt: 0.75, lineHeight: 1.15 }}>
							{value}
						</Typography>
						{hint ? (
							<Typography variant="caption" color="text.secondary">
								{hint}
							</Typography>
						) : null}
					</Box>
					{icon ? (
						<Box
							sx={(theme) => ({
								width: 40,
								height: 40,
								borderRadius: 2,
								display: "grid",
								placeItems: "center",
								fontSize: 20,
								bgcolor:
									theme.palette.mode === "dark" ? palette.darkBg : palette.bg,
								color:
									theme.palette.mode === "dark" ? palette.darkFg : palette.fg,
								flexShrink: 0,
							})}
						>
							{icon}
						</Box>
					) : null}
				</Stack>
			</CardContent>
		</CardMui>
	);
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

export function Alert({
	tone = "error",
	children,
}: {
	tone?: "error" | "success" | "info" | "warning";
	children: ReactNode;
}) {
	return (
		<AlertMui severity={tone} variant="standard">
			{children}
		</AlertMui>
	);
}

export function EmptyState({
	title,
	description,
	action,
}: {
	title: string;
	description?: string;
	action?: ReactNode;
}) {
	return (
		<Stack
			spacing={1}
			sx={{
				alignItems: "center",
				justifyContent: "center",
				px: 3,
				py: 7,
				textAlign: "center",
			}}
		>
			<Box
				sx={{
					width: 48,
					height: 48,
					borderRadius: 3,
					display: "grid",
					placeItems: "center",
					bgcolor: "action.hover",
					color: "text.secondary",
					mb: 1,
				}}
			>
				<InboxOutlined fontSize="small" />
			</Box>
			<Typography variant="subtitle2">{title}</Typography>
			{description ? (
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ maxWidth: 420 }}
				>
					{description}
				</Typography>
			) : null}
			{action ? <Box sx={{ pt: 1 }}>{action}</Box> : null}
		</Stack>
	);
}

export function Spinner({ className }: { className?: string }) {
	return <CircularProgress size={18} thickness={5} className={cn(className)} />;
}

export function PageHeader({
	title,
	description,
	action,
}: {
	title: string;
	description?: string;
	action?: ReactNode;
}) {
	return (
		<Stack
			direction={{ xs: "column", sm: "row" }}
			spacing={2}
			sx={{
				alignItems: { xs: "flex-start", sm: "flex-end" },
				justifyContent: "space-between",
			}}
		>
			<Box sx={{ minWidth: 0 }}>
				<Typography variant="h4" component="h1">
					{title}
				</Typography>
				{description ? (
					<Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
						{description}
					</Typography>
				) : null}
			</Box>
			{action ? <Box sx={{ flexShrink: 0 }}>{action}</Box> : null}
		</Stack>
	);
}

/* ------------------------------------------------------------------ */
/* Layout helpers                                                      */
/* ------------------------------------------------------------------ */

/** Vertical page section with consistent spacing. */
export function PageStack({ children }: { children: ReactNode }) {
	return <Stack spacing={3}>{children}</Stack>;
}

/** Responsive CSS grid used in place of Tailwind grid utilities. */
export function Grid({
	children,
	columns = 3,
	sx,
}: {
	children: ReactNode;
	columns?: 2 | 3 | 4;
	sx?: SxProps<Theme>;
}) {
	return (
		<Box
			sx={[
				{
					display: "grid",
					gap: 2,
					gridTemplateColumns: {
						xs: "1fr",
						sm: `repeat(2, minmax(0, 1fr))`,
						lg: `repeat(${columns}, minmax(0, 1fr))`,
					},
				},
				...(Array.isArray(sx) ? sx : [sx]),
			]}
		>
			{children}
		</Box>
	);
}

/** Responsive stat grid that fills as many columns as the viewport allows. */
export function StatGrid({ children }: { children: ReactNode }) {
	return (
		<Box
			sx={{
				display: "grid",
				gap: 2,
				gridTemplateColumns: {
					xs: "1fr",
					sm: "repeat(2, minmax(0, 1fr))",
					xl: "repeat(4, minmax(0, 1fr))",
				},
			}}
		>
			{children}
		</Box>
	);
}

/** Label/value row for detail panels. */
export function DetailRow({
	label,
	value,
	mono = false,
}: {
	label: ReactNode;
	value: ReactNode;
	mono?: boolean;
}) {
	return (
		<Stack
			direction="row"
			spacing={2}
			sx={{
				alignItems: "flex-start",
				justifyContent: "space-between",
				py: 0.75,
			}}
		>
			<Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>
				{label}
			</Typography>
			<Box
				dir={mono ? "ltr" : undefined}
				sx={{
					minWidth: 0,
					textAlign: "end",
					wordBreak: "break-word",
					fontFamily: mono
						? "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
						: undefined,
					fontSize: mono ? 12.5 : undefined,
				}}
			>
				{value}
			</Box>
		</Stack>
	);
}

export interface DataColumn<T> {
	key: string;
	header: ReactNode;
	align?: "left" | "right" | "center";
	width?: number | string;
	render: (row: T) => ReactNode;
}

/** Compact MUI table with consistent header and hover styling. */
export function DataTable<T>({
	columns,
	rows,
	getRowKey,
	empty,
}: {
	columns: DataColumn<T>[];
	rows: T[];
	getRowKey: (row: T) => string;
	empty?: ReactNode;
}) {
	if (rows.length === 0 && empty) return <>{empty}</>;
	return (
		<TableContainer sx={{ overflowX: "auto" }}>
			<Table size="small" sx={{ minWidth: 640 }}>
				<TableHead>
					<TableRow>
						{columns.map((column) => (
							<TableCell
								key={column.key}
								align={column.align}
								sx={{ width: column.width, whiteSpace: "nowrap" }}
							>
								{column.header}
							</TableCell>
						))}
					</TableRow>
				</TableHead>
				<TableBody>
					{rows.map((row) => (
						<TableRow key={getRowKey(row)} hover>
							{columns.map((column) => (
								<TableCell key={column.key} align={column.align}>
									{column.render(row)}
								</TableCell>
							))}
						</TableRow>
					))}
				</TableBody>
			</Table>
		</TableContainer>
	);
}
