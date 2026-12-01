import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Container from "@mui/material/Container";
import Divider from "@mui/material/Divider";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute, useRouter } from "@tanstack/react-router";

import { LanguageToggle, useI18n } from "@/lib/i18n-react";
import { ThemeModeToggle } from "@/lib/theme-mode-react";

export const Route = createFileRoute("/")({ component: LandingPage });

function LandingPage() {
	const { session } = Route.useRouteContext();
	const { t } = useI18n();
	const router = useRouter();

	const features = [
		{
			title: t({ fa: "مدیریت حساب", en: "Account management" }),
			body: t({
				fa: "حساب‌های اینستاگرام را متصل کنید، اطلاعات ورود را رمزنگاری‌شده ذخیره کنید و سلامت ورود را در زمان واقعی ببینید.",
				en: "Connect Instagram accounts, store credentials encrypted, and watch login health in real time.",
			}),
			icon: "🔐",
		},
		{
			title: t({ fa: "خودکارسازی رشد", en: "Growth automation" }),
			body: t({
				fa: "ورکرهای InstaPy با برنامه‌ای ایمن و شبیه انسان، پسند می‌کنند، دنبال می‌کنند، نظر می‌دهند و استوری می‌بینند.",
				en: "InstaPy workers like, follow, comment and watch stories on a safe, human-like schedule.",
			}),
			icon: "⚙️",
		},
		{
			title: t({ fa: "تحلیل‌ها و گزارش‌ها", en: "Analytics & logs" }),
			body: t({
				fa: "نمودارهای تعامل روزانه به‌همراه گزارش کامل هر اقدامی که ورکر انجام داده است.",
				en: "Daily interaction charts plus a full activity log of every action the worker performed.",
			}),
			icon: "📈",
		},
	];

	const steps = [
		t({
			fa: "حساب کاربری بسازید و یک پروفایل اینستاگرام اضافه کنید.",
			en: "Create your account and add an Instagram profile.",
		}),
		t({
			fa: "هشتگ‌ها، مخاطبان هدف و محدودیت‌های روزانه را انتخاب کنید.",
			en: "Pick hashtags, target audiences and daily limits.",
		}),
		t({
			fa: "زمان‌بند یک کار در صف می‌گذارد؛ ورکر پایتون InstaPy را اجرا می‌کند.",
			en: "The scheduler queues a job; a Python worker runs InstaPy.",
		}),
		t({
			fa: "نتیجه‌ها را در زمان واقعی روی داشبورد ببینید.",
			en: "Watch results land on your dashboard in real time.",
		}),
	];

	const go = (to: "/login" | "/signup" | "/dashboard") =>
		router.navigate({ to });

	return (
		<Box
			sx={(theme) => ({
				minHeight: "100vh",
				background:
					theme.palette.mode === "dark"
						? "linear-gradient(180deg, #15151f 0%, #0b0b12 100%)"
						: "linear-gradient(180deg, #ffffff 0%, #f6f6fb 100%)",
			})}
		>
			<Container maxWidth="lg">
				<Stack
					direction="row"
					spacing={2}
					sx={{
						alignItems: "center",
						justifyContent: "space-between",
						py: 2.5,
					}}
				>
					<Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
						<Box
							sx={{
								width: 36,
								height: 36,
								borderRadius: 2,
								display: "grid",
								placeItems: "center",
								background: "linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)",
								color: "white",
								fontWeight: 800,
								fontSize: 14,
							}}
						>
							G
						</Box>
						<Typography variant="h6" component="span">
							Growly
						</Typography>
					</Stack>
					<Stack
						direction="row"
						spacing={1}
						sx={{ alignItems: "center", flexWrap: "wrap" }}
					>
						{session ? (
							<Button onClick={() => go("/dashboard")}>
								{t({ fa: "باز کردن داشبورد", en: "Open dashboard" })}
							</Button>
						) : (
							<>
								<Button
									variant="text"
									color="secondary"
									onClick={() => go("/login")}
								>
									{t({ fa: "ورود", en: "Log in" })}
								</Button>
								<Button onClick={() => go("/signup")}>
									{t({ fa: "شروع کنید", en: "Get started" })}
								</Button>
							</>
						)}
						<LanguageToggle />
						<ThemeModeToggle />
					</Stack>
				</Stack>
			</Container>

			<Container maxWidth="lg" sx={{ pb: 10 }}>
				<Box
					sx={{
						display: "grid",
						gap: 6,
						alignItems: "center",
						gridTemplateColumns: { xs: "1fr", lg: "1fr 1fr" },
						py: { xs: 6, lg: 10 },
					}}
				>
					<Box>
						<Box
							component="span"
							sx={(theme) => ({
								display: "inline-flex",
								alignItems: "center",
								borderRadius: 999,
								bgcolor:
									theme.palette.mode === "dark"
										? "rgba(129, 140, 248, 0.16)"
										: "#eef2ff",
								color: theme.palette.mode === "dark" ? "#a5b4fc" : "#4338ca",
								px: 1.5,
								py: 0.5,
								fontSize: 12,
								fontWeight: 600,
								border: 1,
								borderColor:
									theme.palette.mode === "dark"
										? "rgba(129, 140, 248, 0.3)"
										: "rgba(79,70,229,0.22)",
							})}
						>
							{t({ fa: "مبتنی بر InstaPy", en: "Powered by InstaPy" })}
						</Box>
						<Typography
							variant="h2"
							component="h1"
							sx={{ mt: 2.5, fontSize: { xs: 34, sm: 46 }, lineHeight: 1.15 }}
						>
							{t({
								fa: "حساب‌های اینستاگرام را خودکار رشد دهید",
								en: "Grow Instagram accounts on autopilot",
							})}
						</Typography>
						<Typography
							variant="body1"
							color="text.secondary"
							sx={{ mt: 2.5, maxWidth: 560, fontSize: 17, lineHeight: 1.8 }}
						>
							{t({
								fa: "یک پنل کنترل چندکاربره برای InstaPy: کاربران حساب‌ها و تنظیمات رشد را مدیریت می‌کنند، مدیران پلتفرم را اداره می‌کنند و یک گروه ورکر خودکارسازی را اجرا می‌کند.",
								en: "A multi-tenant control panel for InstaPy: users manage accounts and growth settings, admins run the platform, and a worker fleet executes the automation.",
							})}
						</Typography>
						<Stack
							direction="row"
							spacing={1.5}
							sx={{ mt: 4, flexWrap: "wrap" }}
						>
							<Button
								size="large"
								onClick={() => go(session ? "/dashboard" : "/signup")}
							>
								{session
									? t({ fa: "رفتن به داشبورد", en: "Go to dashboard" })
									: t({ fa: "ساخت حساب", en: "Create an account" })}
							</Button>
							<Button
								size="large"
								variant="outlined"
								color="secondary"
								onClick={() => go("/login")}
							>
								{t({ fa: "ورود", en: "Log in" })}
							</Button>
						</Stack>
					</Box>

					<Card sx={{ p: 0.5 }}>
						<CardContent>
							<Stack
								direction="row"
								sx={{
									alignItems: "flex-start",
									justifyContent: "space-between",
									pb: 2,
									borderBottom: 1,
									borderColor: "divider",
								}}
							>
								<Box>
									<Typography
										variant="caption"
										color="text.secondary"
										sx={{ fontWeight: 700, textTransform: "uppercase" }}
									>
										{t({
											fa: "تعاملات این هفته",
											en: "Interactions this week",
										})}
									</Typography>
									<Typography variant="h4" sx={{ mt: 0.5 }}>
										1,284
									</Typography>
								</Box>
								<Box
									sx={(theme) => ({
										borderRadius: 2,
										bgcolor:
											theme.palette.mode === "dark"
												? "rgba(52, 211, 153, 0.16)"
												: "#ecfdf5",
										color:
											theme.palette.mode === "dark" ? "#6ee7b7" : "#047857",
										px: 1.25,
										py: 0.5,
										fontSize: 12,
										fontWeight: 700,
									})}
								>
									+18%
								</Box>
							</Stack>
							<Box
								sx={{
									mt: 2.5,
									display: "grid",
									gridTemplateColumns: "repeat(3, 1fr)",
									gap: 1.5,
									textAlign: "center",
								}}
							>
								{[
									{ label: t({ fa: "پسندها", en: "Likes" }), value: "812" },
									{
										label: t({ fa: "دنبال‌کردن‌ها", en: "Follows" }),
										value: "296",
									},
									{ label: t({ fa: "نظرها", en: "Comments" }), value: "176" },
								].map((item) => (
									<Box
										key={item.label}
										sx={{
											borderRadius: 2,
											bgcolor: "action.hover",
											px: 1.5,
											py: 2,
										}}
									>
										<Typography variant="h6">{item.value}</Typography>
										<Typography variant="caption" color="text.secondary">
											{item.label}
										</Typography>
									</Box>
								))}
							</Box>
							<Stack
								spacing={1}
								sx={{ mt: 2.5, pt: 2, borderTop: 1, borderColor: "divider" }}
							>
								<Typography variant="caption" color="text.secondary">
									✅ @studio.cafe —{" "}
									{t({
										fa: "۲۴ پست را در #coffeelover پسندید",
										en: "liked 24 posts on #coffeelover",
									})}
								</Typography>
								<Typography variant="caption" color="text.secondary">
									✅ @studio.cafe —{" "}
									{t({
										fa: "۶ حساب را دنبال کرد، استوری‌ها دیده شد",
										en: "followed 6 accounts, stories watched",
									})}
								</Typography>
								<Typography variant="caption" sx={{ color: "warning.dark" }}>
									🕒{" "}
									{t({
										fa: "اجرای بعدی تا ۲ ساعت و ۱۵ دقیقه دیگر",
										en: "Next run scheduled in 2h 15m",
									})}
								</Typography>
							</Stack>
						</CardContent>
					</Card>
				</Box>

				<Box
					sx={{
						display: "grid",
						gap: 2.5,
						gridTemplateColumns: {
							xs: "1fr",
							sm: "repeat(3, minmax(0, 1fr))",
						},
					}}
				>
					{features.map((feature) => (
						<Card key={feature.title}>
							<CardContent>
								<Typography sx={{ fontSize: 26 }}>{feature.icon}</Typography>
								<Typography variant="subtitle1" sx={{ mt: 1.5 }}>
									{feature.title}
								</Typography>
								<Typography
									variant="body2"
									color="text.secondary"
									sx={{ mt: 1, lineHeight: 1.8 }}
								>
									{feature.body}
								</Typography>
							</CardContent>
						</Card>
					))}
				</Box>

				<Card sx={{ mt: 8 }}>
					<CardContent sx={{ p: { xs: 3, sm: 4 } }}>
						<Typography variant="h5">
							{t({ fa: "چطور کار می‌کند", en: "How it works" })}
						</Typography>
						<Box
							component="ol"
							sx={{
								m: 0,
								mt: 3,
								p: 0,
								listStyle: "none",
								display: "grid",
								gap: 2.5,
								gridTemplateColumns: {
									xs: "1fr",
									sm: "repeat(2, minmax(0, 1fr))",
									lg: "repeat(4, minmax(0, 1fr))",
								},
							}}
						>
							{steps.map((step, index) => (
								<Box
									component="li"
									key={step}
									sx={{ display: "flex", gap: 1.5 }}
								>
									<Box
										sx={{
											width: 28,
											height: 28,
											flexShrink: 0,
											borderRadius: "50%",
											display: "grid",
											placeItems: "center",
											bgcolor: "primary.main",
											color: "white",
											fontSize: 12,
											fontWeight: 700,
										}}
									>
										{index + 1}
									</Box>
									<Typography variant="body2" color="text.secondary">
										{step}
									</Typography>
								</Box>
							))}
						</Box>
					</CardContent>
				</Card>
			</Container>

			<Divider />
			<Typography
				variant="caption"
				color="text.secondary"
				component="footer"
				sx={{ display: "block", textAlign: "center", py: 3 }}
			>
				{t({
					fa: "Growly · پنل خودکارسازی اینستاگرام مبتنی بر InstaPy",
					en: "Growly · Instagram automation panel built on InstaPy",
				})}
			</Typography>
		</Box>
	);
}
