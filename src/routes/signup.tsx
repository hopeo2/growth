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
import { getPublicConfig, signUpFn } from "@/lib/auth.functions";
import { LanguageToggle, useI18n } from "@/lib/i18n-react";
import { ThemeModeToggle } from "@/lib/theme-mode-react";
import { errorMessage } from "@/lib/utils";

export const Route = createFileRoute("/signup")({
	loader: () => getPublicConfig(),
	beforeLoad: ({ context }) => {
		if (context.session) {
			throw redirect({ to: "/dashboard" });
		}
	},
	component: SignupPage,
});

function SignupPage() {
	const router = useRouter();
	const config = Route.useLoaderData();
	const { t } = useI18n();
	const [displayName, setDisplayName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		setError(null);
		setLoading(true);
		try {
			await signUpFn({ data: { email, password, displayName } });
			await router.invalidate();
			await router.navigate({ to: "/dashboard" });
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
			<Box sx={{ width: "100%", maxWidth: 400 }}>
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
							{t({ fa: "ساخت حساب کاربری", en: "Create your account" })}
						</Typography>
						<Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
							{t({
								fa: "در چند دقیقه رشد خودکار اینستاگرام را شروع کنید.",
								en: "Start automating Instagram growth in a few minutes.",
							})}
						</Typography>

						{!config.registrationOpen ? (
							<Box sx={{ mt: 2.5 }}>
								<Alert tone="warning">
									{t({
										fa: "ثبت‌نام در حال حاضر بسته است. لطفاً بعداً دوباره تلاش کنید.",
										en: "Registration is currently closed. Please try again later.",
									})}
								</Alert>
							</Box>
						) : (
							<form onSubmit={handleSubmit}>
								<Stack spacing={2} sx={{ mt: 2.5 }}>
									{error ? <Alert>{error}</Alert> : null}
									<Field label={t({ fa: "نام", en: "Name" })}>
										<Input
											required
											value={displayName}
											onChange={(event) => setDisplayName(event.target.value)}
											placeholder={t({
												fa: "نام و نام خانوادگی",
												en: "Jane Doe",
											})}
										/>
									</Field>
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
									<Field
										label={t({ fa: "رمز عبور", en: "Password" })}
										hint={t({
											fa: "حداقل ۸ کاراکتر",
											en: "At least 8 characters",
										})}
									>
										<Input
											type="password"
											required
											minLength={8}
											autoComplete="new-password"
											dir="ltr"
											value={password}
											onChange={(event) => setPassword(event.target.value)}
											placeholder="••••••••"
										/>
									</Field>
									<Button
										type="submit"
										loading={loading}
										sx={{ width: "100%" }}
									>
										{t({ fa: "ساخت حساب", en: "Create account" })}
									</Button>
								</Stack>
							</form>
						)}

						<Typography
							variant="body2"
							color="text.secondary"
							sx={{ mt: 2.5, textAlign: "center" }}
						>
							{t({ fa: "قبلاً ثبت‌نام کرده‌اید؟", en: "Already registered?" })}{" "}
							<Link
								to="/login"
								style={{
									color: "#4f46e5",
									fontWeight: 600,
									textDecoration: "none",
								}}
							>
								{t({ fa: "ورود", en: "Log in" })}
							</Link>
						</Typography>
					</CardContent>
				</Card>
			</Box>
		</Box>
	);
}
