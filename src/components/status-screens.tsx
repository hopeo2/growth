import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { type ErrorComponentProps, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useI18n } from "@/lib/i18n-react";

/**
 * Shared, themed full-page status screens used by the router for 404s
 * (`notFoundComponent`) and unhandled route errors (`defaultErrorComponent`).
 * They translate via the i18n provider and use MUI so they match the app.
 */
function StatusScreen({
	title,
	message,
	children,
}: {
	title: ReactNode;
	message: ReactNode;
	children: ReactNode;
}) {
	return (
		<Box
			sx={{
				minHeight: "100vh",
				display: "grid",
				placeItems: "center",
				px: 2,
				textAlign: "center",
			}}
		>
			<Stack spacing={2} sx={{ alignItems: "center" }}>
				<Typography variant="h3" sx={{ fontWeight: 800 }}>
					{title}
				</Typography>
				<Typography color="text.secondary">{message}</Typography>
				<Stack direction="row" spacing={1.5}>
					{children}
				</Stack>
			</Stack>
		</Box>
	);
}

export function NotFoundPage() {
	const { t } = useI18n();

	return (
		<StatusScreen
			title="404"
			message={t({
				fa: "صفحهای که دنبالش هستید پیدا نشد.",
				en: "The page you are looking for could not be found.",
			})}
		>
			<Button component={Link} to="/" variant="contained">
				{t({ fa: "بازگشت به خانه", en: "Back to home" })}
			</Button>
		</StatusScreen>
	);
}

export function MaintenancePage() {
	const { t } = useI18n();

	return (
		<StatusScreen
			title={t({ fa: "تعمیرات", en: "Maintenance" })}
			message={t({
				fa: "Growly موقتاً در حال تعمیر است. لطفاً کمی بعد دوباره تلاش کنید.",
				en: "Growly is temporarily under maintenance. Please check back shortly.",
			})}
		>
			<Button
				variant="outlined"
				onClick={() => {
					window.location.reload();
				}}
			>
				{t({ fa: "تلاش دوباره", en: "Try again" })}
			</Button>
		</StatusScreen>
	);
}

export function ErrorPage({ reset }: ErrorComponentProps) {
	const { t } = useI18n();

	return (
		<StatusScreen
			title={t({ fa: "خطایی رخ داد", en: "Something went wrong" })}
			message={t({
				fa: "مشکلی در بارگذاری این صفحه پیش آمد. لطفاً دوباره تلاش کنید.",
				en: "There was a problem loading this page. Please try again.",
			})}
		>
			<Button variant="contained" onClick={() => reset()}>
				{t({ fa: "تلاش دوباره", en: "Try again" })}
			</Button>
			<Button component={Link} to="/" variant="outlined">
				{t({ fa: "بازگشت به خانه", en: "Back to home" })}
			</Button>
		</StatusScreen>
	);
}
