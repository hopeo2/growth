import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";

import { RunJobButton } from "@/components/run-job-button";
import {
	Alert,
	Badge,
	Button,
	Card,
	CardBody,
	CardHeader,
	DataTable,
	EmptyState,
	Field,
	Grid,
	Input,
	PageHeader,
	PageStack,
	StatCard,
} from "@/components/ui";
import {
	createAccountFn,
	listAccountsFn,
} from "@/functions/accounts.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime, formatNumber } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/accounts/")({
	loader: () => listAccountsFn(),
	component: AccountsPage,
});

function AccountsPage() {
	const accounts = Route.useLoaderData();
	const router = useRouter();
	const createAccount = useServerFn(createAccountFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();
	const { timeZone } = useTimeZone();
	const [showForm, setShowForm] = useState(accounts.length === 0);
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [proxy, setProxy] = useState("");

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		const holder: { value: { id: string } | null } = { value: null };
		const ok = await run(async () => {
			holder.value = await createAccount({
				data: { username, password, proxyUrl: proxy || undefined },
			});
		});
		if (ok && holder.value) {
			setUsername("");
			setPassword("");
			setProxy("");
			setShowForm(false);
			// Open the account straight away so the login check (and any code
			// Instagram asks for) is visible instead of hidden in the list.
			await router.navigate({
				to: "/accounts/$accountId",
				params: { accountId: holder.value.id },
			});
		}
	}

	const totalFollowers = accounts.reduce(
		(sum, account) => sum + account.followers,
		0,
	);

	const isLoggedIn = (account: (typeof accounts)[number]) =>
		Boolean(account.lastLoginAt) &&
		account.status !== "error" &&
		account.status !== "pending" &&
		account.status !== "verification_required";

	return (
		<PageStack>
			<PageHeader
				title={t("nav.accounts")}
				description={t({
					fa: "حساب‌های اینستاگرامی را که ورکرها اداره می‌کنند متصل و مدیریت کنید.",
					en: "Connect and manage the Instagram accounts the workers operate.",
				})}
				action={
					<Button
						variant="outline"
						onClick={() => setShowForm((value) => !value)}
					>
						{showForm
							? t("common.close")
							: t({ fa: "افزودن حساب", en: "Add account" })}
					</Button>
				}
			/>

			<Grid columns={3}>
				<StatCard
					label={t("nav.accounts")}
					value={accounts.length}
					icon="👤"
					tone="indigo"
				/>
				<StatCard
					label={t({ fa: "فعال", en: "Active" })}
					value={
						accounts.filter((account) => account.status === "active").length
					}
					icon="✅"
					tone="emerald"
				/>
				<StatCard
					label={t({ fa: "مجموع دنبال‌کننده‌ها", en: "Total followers" })}
					value={formatNumber(totalFollowers)}
					icon="❤️"
					tone="amber"
				/>
			</Grid>

			{showForm ? (
				<Card>
					<CardHeader
						title={t({
							fa: "افزودن حساب اینستاگرام",
							en: "Add an Instagram account",
						})}
						description={t({
							fa: "اطلاعات ورود پیش از ذخیره با AES-256-GCM رمزنگاری می‌شود.",
							en: "Credentials are encrypted with AES-256-GCM before they are stored.",
						})}
					/>
					<CardBody>
						<form onSubmit={handleSubmit}>
							<Stack spacing={2.5}>
								{error ? <Alert>{error}</Alert> : null}
								<Box
									sx={{
										display: "grid",
										gap: 2,
										gridTemplateColumns: {
											xs: "1fr",
											sm: "repeat(3, minmax(0, 1fr))",
										},
									}}
								>
									<Field
										label={t({
											fa: "نام کاربری اینستاگرام",
											en: "Instagram username",
										})}
									>
										<Input
											required
											dir="ltr"
											value={username}
											onChange={(event) => setUsername(event.target.value)}
											placeholder="studio.cafe"
										/>
									</Field>
									<Field
										label={t({
											fa: "رمز عبور اینستاگرام",
											en: "Instagram password",
										})}
									>
										<Input
											type="password"
											required
											dir="ltr"
											value={password}
											onChange={(event) => setPassword(event.target.value)}
											placeholder="••••••••"
										/>
									</Field>
									<Field
										label={t({
											fa: "پروکسی (اختیاری)",
											en: "Proxy (optional)",
										})}
										hint={t({
											fa: "http://، https:// یا socks5://",
											en: "http://, https:// or socks5://",
										})}
									>
										<Input
											dir="ltr"
											value={proxy}
											onChange={(event) => setProxy(event.target.value)}
											placeholder="socks5://user:pass@host:1080"
										/>
									</Field>
								</Box>
								<Stack
									direction={{ xs: "column", sm: "row" }}
									spacing={2}
									sx={{ alignItems: { sm: "center" } }}
								>
									<Button type="submit" loading={pending}>
										{t({ fa: "اتصال حساب", en: "Connect account" })}
									</Button>
									<Typography variant="caption" color="text.secondary">
										{t({
											fa: "پس از اتصال، بررسی ورود اجرا می‌شود. اگر اینستاگرام کد تأیید بخواهد، در صفحه همین حساب از شما خواسته می‌شود.",
											en: "A login check runs immediately. If Instagram asks for a verification code, you will be prompted on this account's page.",
										})}
									</Typography>
								</Stack>
							</Stack>
						</form>
					</CardBody>
				</Card>
			) : null}

			<Card>
				<CardHeader
					title={t({ fa: "حساب‌های متصل", en: "Connected accounts" })}
					description={t(
						{ fa: "{count} حساب", en: "{count} account(s)" },
						{ count: accounts.length },
					)}
				/>
				<DataTable
					rows={accounts}
					getRowKey={(account) => account.id}
					empty={
						<EmptyState
							title={t({ fa: "هنوز حسابی نیست", en: "No accounts yet" })}
							description={t({
								fa: "اولین حساب اینستاگرام خود را اضافه کنید تا خودکارسازی رشد شروع شود.",
								en: "Add your first Instagram account to start automating growth.",
							})}
						/>
					}
					columns={[
						{
							key: "account",
							header: t({ fa: "حساب", en: "Account" }),
							render: (account) => (
								<Link
									to="/accounts/$accountId"
									params={{ accountId: account.id }}
									style={{ textDecoration: "none" }}
								>
									<Typography
										variant="body2"
										dir="ltr"
										sx={{
											fontWeight: 650,
											color: "text.primary",
											"&:hover": { color: "primary.main" },
										}}
									>
										@{account.username}
									</Typography>
								</Link>
							),
						},
						{
							key: "status",
							header: t({ fa: "وضعیت", en: "Status" }),
							render: (account) => (
								<Badge variant={account.status}>
									{t(statusText(account.status))}
								</Badge>
							),
						},
						{
							key: "followers",
							header: t({ fa: "دنبال‌کننده", en: "Followers" }),
							render: (account) => formatNumber(account.followers),
						},
						{
							key: "growth",
							header: t({ fa: "رشد", en: "Growth" }),
							render: (account) =>
								account.growthEnabled ? (
									<Badge variant="active">{t("common.enabled")}</Badge>
								) : (
									<Badge variant="paused">{t("common.disabled")}</Badge>
								),
						},
						{
							key: "lastRun",
							header: t({ fa: "آخرین اجرا", en: "Last run" }),
							render: (account) => (
								<Typography variant="body2" color="text.secondary">
									{account.lastRunAt
										? formatDateTime(account.lastRunAt, lang, timeZone)
										: t("common.never")}
								</Typography>
							),
						},
						{
							key: "actions",
							header: t({ fa: "اقدامات", en: "Actions" }),
							align: "right",
							render: (account) => (
								<Stack
									direction="row"
									spacing={1}
									sx={{ justifyContent: "flex-end" }}
								>
									{isLoggedIn(account) ? (
										<Badge variant="active">
											{t({ fa: "وارد شده", en: "Signed in" })}
										</Badge>
									) : (
										<RunJobButton
											accountId={account.id}
											type="login_check"
											variant="outline"
											size="sm"
											label={t({ fa: "ورود", en: "Login" })}
											onDone={() =>
												router.navigate({
													to: "/accounts/$accountId",
													params: { accountId: account.id },
												})
											}
										/>
									)}
									<Button
										size="sm"
										variant="ghost"
										onClick={() =>
											router.navigate({
												to: "/accounts/$accountId",
												params: { accountId: account.id },
											})
										}
									>
										{t({ fa: "مدیریت", en: "Manage" })}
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
