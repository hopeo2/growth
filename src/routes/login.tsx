import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import {
	createFileRoute,
	Link,
	redirect,
	useRouter,
} from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { Alert, Button, Field, Input } from "@/components/ui";
import { signInFn } from "@/lib/auth.functions";
import { LanguageToggle, useI18n } from "@/lib/i18n-react";
import { ThemeModeToggle } from "@/lib/theme-mode-react";
import { errorMessage } from "@/lib/utils";

function sanitizeRedirect(value: unknown): string | undefined {
	if (
		typeof value !== "string" ||
		!value.startsWith("/") ||
		value.startsWith("//")
	) {
		return undefined;
	}
	return value;
}

export const Route = createFileRoute("/login")({
	validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
		redirect: sanitizeRedirect(search.redirect),
	}),
	beforeLoad: ({ context, search }) => {
		if (context.session) {
			// `search.redirect` is a full href (it comes from `location.href`), so
			// it can carry a query string or hash. `href` parses those correctly;
			// `to` would bake them into the pathname and fail to match a route.
			throw redirect({ href: search.redirect ?? "/dashboard" });
		}
	},
	component: LoginPage,
});

function LoginPage() {
	const router = useRouter();
	const search = Route.useSearch();
	const redirectTo = search.redirect ?? "/dashboard";
	const { t } = useI18n();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		setError(null);
		setLoading(true);
		try {
			await signInFn({ data: { email, password } });
			await router.invalidate();
			// `redirectTo` is an href (from `location.href`), which may include a
			// query string or hash. Use `href` so those are parsed instead of
			// being treated as part of the path.
			await router.navigate({ href: redirectTo });
		} catch (caught) {
			setError(errorMessage(caught));
		} finally {
			setLoading(false);
		}
	}

	return (
		<Box
			sx={(theme) => ({
				position: "relative",
				minHeight: "100vh",
				display: "grid",
				placeItems: "center",
				px: 2,
				py: 6,
				background:
					theme.palette.mode === "dark"
						? "linear-gradient(180deg, #15151f 0%, #0b0b12 100%)"
						: "linear-gradient(180deg, #ffffff 0%, #f6f6fb 100%)",
			})}
		>
			<Box
				sx={{ position: "absolute", insetBlockStart: 16, insetInlineEnd: 16 }}
			>
				<Stack direction="row" spacing={1}>
					<LanguageToggle />
					<ThemeModeToggle />
				</Stack>
			</Box>
			<Box sx={{ width: "100%", maxWidth: 380 }}>
				<Link
					to="/"
					style={{
						textDecoration: "none",
						display: "flex",
						justifyContent: "center",
						marginBottom: 24,
					}}
				>
					<Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
						<Box
							sx={{
								width: 34,
								height: 34,
								borderRadius: 2,
								display: "grid",
								placeItems: "center",
								background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
								color: "white",
								fontWeight: 800,
								fontSize: 13,
							}}
						>
							G
						</Box>
						<Typography variant="h6" component="span" color="text.primary">
							Growly
						</Typography>
					</Stack>
				</Link>

				<Card>
					<CardContent sx={{ p: 3 }}>
						<Typography variant="h6">
							{t({ fa: "خوش آمدید", en: "Welcome back" })}
						</Typography>
						<Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
							{t({
								fa: "برای مدیریت حساب‌های اینستاگرام وارد شوید.",
								en: "Log in to manage your Instagram accounts.",
							})}
						</Typography>

						<form onSubmit={handleSubmit}>
							<Stack spacing={2} sx={{ mt: 2.5 }}>
								{error ? <Alert>{error}</Alert> : null}
								<Field label={t({ fa: "ایمیل", en: "Email" })}>
									<Input
										type="email"
										required
										autoComplete="email"
										dir="ltr"
										value={email}
										onChange={(event) => setEmail(event.target.value)}
										placeholder="you@example.com"
									/>
								</Field>
								<Field label={t({ fa: "رمز عبور", en: "Password" })}>
									<Input
										type="password"
										required
										autoComplete="current-password"
										dir="ltr"
										value={password}
										onChange={(event) => setPassword(event.target.value)}
										placeholder="••••••••"
									/>
								</Field>
								<Button type="submit" loading={loading} sx={{ width: "100%" }}>
									{t({ fa: "ورود", en: "Log in" })}
								</Button>
							</Stack>
						</form>

						<Typography
							variant="body2"
							color="text.secondary"
							sx={{ mt: 2.5, textAlign: "center" }}
						>
							{t({ fa: "حساب ندارید؟", en: "No account yet?" })}{" "}
							<Link
								to="/signup"
								style={{
									color: "#4f46e5",
									fontWeight: 600,
									textDecoration: "none",
								}}
							>
								{t({ fa: "ثبت‌نام", en: "Sign up" })}
							</Link>
						</Typography>
					</CardContent>
				</Card>
			</Box>
		</Box>
	);
}
