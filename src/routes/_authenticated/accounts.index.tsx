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
	EmptyState,
	Field,
	Input,
	PageHeader,
	StatCard,
} from "@/components/ui";
import {
	createAccountFn,
	listAccountsFn,
} from "@/functions/accounts.functions";
import { statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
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

	return (
		<div className="space-y-6">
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

			<div className="grid gap-4 sm:grid-cols-3">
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
			</div>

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
						<form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-3">
							{error ? (
								<div className="sm:col-span-3">
									<Alert>{error}</Alert>
								</div>
							) : null}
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
								label={t({ fa: "پروکسی (اختیاری)", en: "Proxy (optional)" })}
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
							<div className="flex flex-wrap items-center gap-3 sm:col-span-3">
								<Button type="submit" loading={pending}>
									{t({ fa: "اتصال حساب", en: "Connect account" })}
								</Button>
								<p className="text-xs text-zinc-500">
									{t({
										fa: "پس از اتصال، بررسی ورود اجرا می‌شود. اگر اینستاگرام کد تأیید بخواهد، در صفحه همین حساب از شما خواسته می‌شود.",
										en: "A login check runs immediately. If Instagram asks for a verification code, you will be prompted on this account's page.",
									})}
								</p>
							</div>
						</form>
					</CardBody>
				</Card>
			) : null}

			{accounts.length === 0 ? (
				<Card>
					<EmptyState
						title={t({ fa: "هنوز حسابی نیست", en: "No accounts yet" })}
						description={t({
							fa: "اولین حساب اینستاگرام خود را اضافه کنید تا خودکارسازی رشد شروع شود.",
							en: "Add your first Instagram account to start automating growth.",
						})}
					/>
				</Card>
			) : (
				<Card>
					<CardHeader
						title={t({ fa: "حساب‌های متصل", en: "Connected accounts" })}
					/>
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead>
								<tr className="border-b border-zinc-100 text-start text-xs uppercase text-zinc-400">
									<th className="px-5 py-3 font-medium">
										{t({ fa: "حساب", en: "Account" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "وضعیت", en: "Status" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "دنبال‌کننده", en: "Followers" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "رشد", en: "Growth" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "آخرین اجرا", en: "Last run" })}
									</th>
									<th className="px-5 py-3 text-end font-medium">
										{t({ fa: "اقدامات", en: "Actions" })}
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-zinc-100">
								{accounts.map((account) => (
									<tr key={account.id}>
										<td className="px-5 py-3">
											<Link
												to="/accounts/$accountId"
												params={{ accountId: account.id }}
												className="font-medium text-zinc-900 hover:text-indigo-600"
												dir="ltr"
											>
												@{account.username}
											</Link>
										</td>
										<td className="px-5 py-3">
											<Badge variant={account.status}>
												{t(statusText(account.status))}
											</Badge>
										</td>
										<td className="px-5 py-3 text-zinc-600">
											{formatNumber(account.followers)}
										</td>
										<td className="px-5 py-3">
											{account.growthEnabled ? (
												<Badge variant="active">{t("common.enabled")}</Badge>
											) : (
												<Badge variant="paused">{t("common.disabled")}</Badge>
											)}
										</td>
										<td className="px-5 py-3 text-zinc-500">
											{account.lastRunAt
												? formatDateTime(account.lastRunAt, lang)
												: t("common.never")}
										</td>
										<td className="px-5 py-3">
											<div className="flex justify-end gap-2">
												<RunJobButton
													accountId={account.id}
													type="login_check"
													variant="outline"
													size="sm"
													label={t({ fa: "ورود", en: "Login" })}
												/>
												<Link
													to="/accounts/$accountId"
													params={{ accountId: account.id }}
													className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
												>
													{t({ fa: "مدیریت", en: "Manage" })}
												</Link>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</Card>
			)}
		</div>
	);
}
