import {
	createFileRoute,
	Link,
	notFound,
	useRouter,
} from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";

import { LoginStatusCard } from "@/components/login-status-card";
import { RunJobButton } from "@/components/run-job-button";
import { SecurityCheckCard } from "@/components/security-check-card";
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
import { VerificationCodeForm } from "@/components/verification-code-form";
import {
	deleteAccountFn,
	getAccountFn,
	updateAccountCredentialsFn,
	updateAccountFn,
} from "@/functions/accounts.functions";
import {
	getWorkerPresenceFn,
	listAccountJobsFn,
} from "@/functions/jobs.functions";
import { jobTypeText, statusText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime, formatNumber, relativeTime } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/accounts/$accountId")({
	loader: async ({ params }) => {
		const [account, jobs, workerPresence] = await Promise.all([
			getAccountFn({ data: { accountId: params.accountId } }),
			listAccountJobsFn({ data: { accountId: params.accountId } }),
			getWorkerPresenceFn(),
		]);
		if (!account) throw notFound();
		return { account, jobs, workerPresence };
	},
	component: AccountDetailPage,
});

const ACTIVE_JOB_STATUSES = new Set([
	"queued",
	"running",
	"awaiting_code",
	"security_check",
]);

function AccountDetailPage() {
	const { account, jobs, workerPresence } = Route.useLoaderData();
	const router = useRouter();
	const updateAccount = useServerFn(updateAccountFn);
	const updateCredentials = useServerFn(updateAccountCredentialsFn);
	const deleteAccount = useServerFn(deleteAccountFn);
	const { pending, error, run } = useMutationAction();
	const { t, lang } = useI18n();
	const [password, setPassword] = useState("");
	const [proxy, setProxy] = useState(account.proxyUrl ?? "");

	const queuedJobs = jobs.filter((job) => job.status === "queued").length;
	const awaitingJob = jobs.find((job) => job.status === "awaiting_code");
	const securityJob = jobs.find((job) => job.status === "security_check");
	const activeLoginJob = jobs.find(
		(job) => job.type === "login_check" && ACTIVE_JOB_STATUSES.has(job.status),
	);
	const hasActiveJob = jobs.some((job) => ACTIVE_JOB_STATUSES.has(job.status));
	const waitingForWorker = queuedJobs > 0 && workerPresence.online === 0;

	// Keep the page live while the worker is doing something: the login status,
	// the verification card and the job table all update on their own.
	useEffect(() => {
		if (!hasActiveJob) return;
		const timer = window.setInterval(() => {
			void router.invalidate();
		}, 5000);
		return () => window.clearInterval(timer);
	}, [hasActiveJob, router]);

	async function handlePassword(event: FormEvent) {
		event.preventDefault();
		const ok = await run(() =>
			updateCredentials({ data: { accountId: account.id, password } }),
		);
		if (ok) setPassword("");
	}

	async function handleProxy(event: FormEvent) {
		event.preventDefault();
		await run(() =>
			updateAccount({
				data: {
					accountId: account.id,
					proxyUrl: proxy || undefined,
				},
			}),
		);
	}

	async function handleToggleStatus() {
		const next = account.status === "paused" ? "active" : "paused";
		await run(() =>
			updateAccount({
				data: {
					accountId: account.id,
					proxyUrl: account.proxyUrl ?? undefined,
					status: next,
				},
			}),
		);
	}

	async function handleDelete() {
		if (
			!window.confirm(
				t(
					{
						fa: "حساب @{username} حذف شود؟ این کار قابل بازگشت نیست.",
						en: "Delete @{username}? This cannot be undone.",
					},
					{ username: account.username },
				),
			)
		) {
			return;
		}
		const ok = await run(() =>
			deleteAccount({ data: { accountId: account.id } }),
		);
		if (ok) await router.navigate({ to: "/accounts" });
	}

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center gap-3">
				<Link
					to="/accounts"
					className="text-sm text-zinc-500 hover:text-zinc-800"
				>
					{lang === "fa" ? "→" : "←"} {t("nav.accounts")}
				</Link>
			</div>

			<PageHeader
				title={`@${account.username}`}
				description={t(
					{ fa: "اضافه شده در {date}", en: "Added {date}" },
					{ date: formatDateTime(account.createdAt, lang) },
				)}
				action={
					<div className="flex flex-wrap gap-2">
						<RunJobButton
							accountId={account.id}
							label={t({ fa: "اجرای رشد", en: "Run growth" })}
						/>
						<Button
							variant="outline"
							onClick={handleToggleStatus}
							loading={pending}
						>
							{account.status === "paused"
								? t({ fa: "ادامه", en: "Resume" })
								: t({ fa: "توقف", en: "Pause" })}
						</Button>
					</div>
				}
			/>

			{error ? <Alert>{error}</Alert> : null}
			{waitingForWorker ? (
				<Alert tone="info">
					{t(
						{
							fa: "{count} کار در صف است، اما هیچ ورکری آنلاین نیست. ورکر را با دستور زیر اجرا کنید:",
							en: "{count} job(s) queued, but no worker is online to run them. Start the worker with",
						},
						{ count: queuedJobs },
					)}{" "}
					<code className="rounded bg-white/60 px-1 py-0.5 font-mono text-xs">
						npm run worker
					</code>
					— {t({ fa: "راهنما:", en: "see" })}{" "}
					<code className="font-mono text-xs">worker/README.md</code>.
				</Alert>
			) : null}

			<LoginStatusCard
				accountId={account.id}
				status={account.status}
				lastLoginAt={account.lastLoginAt}
				lastError={account.lastError}
				activeJobStatus={activeLoginJob?.status ?? null}
			/>

			{awaitingJob ? (
				<VerificationCodeForm
					accountId={account.id}
					jobId={awaitingJob.id}
					username={account.username}
				/>
			) : null}

			{securityJob ? (
				<SecurityCheckCard
					accountId={account.id}
					jobId={securityJob.id}
					message={securityJob.error ?? null}
				/>
			) : null}

			<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
				<StatCard
					label={t({ fa: "وضعیت", en: "Status" })}
					value={
						<Badge variant={account.status}>
							{t(statusText(account.status))}
						</Badge>
					}
					icon="🔐"
				/>
				<StatCard
					label={t({ fa: "دنبال‌کننده‌ها", en: "Followers" })}
					value={formatNumber(account.followers)}
					icon="❤️"
					tone="amber"
				/>
				<StatCard
					label={t({ fa: "دنبال‌شده", en: "Following" })}
					value={formatNumber(account.following)}
					icon="➡️"
				/>
				<StatCard
					label={t({ fa: "پست‌ها", en: "Posts" })}
					value={formatNumber(account.posts)}
					icon="🖼️"
				/>
			</div>

			<div className="grid gap-6 lg:grid-cols-2">
				<Card>
					<CardHeader
						title={t({ fa: "تنظیمات رشد", en: "Growth configuration" })}
						description={t({
							fa: "محدودیت‌های روزانه، اهداف و فیلترهای این حساب.",
							en: "Daily limits, targets and filters for this account.",
						})}
					/>
					<CardBody className="space-y-3 text-sm">
						<div className="flex items-center justify-between">
							<span className="text-zinc-500">
								{t({ fa: "خودکارسازی رشد", en: "Growth automation" })}
							</span>
							<Badge variant={account.growthEnabled ? "active" : "paused"}>
								{account.growthEnabled
									? t("common.enabled")
									: t("common.disabled")}
							</Badge>
						</div>
						<div className="flex items-center justify-between">
							<span className="text-zinc-500">
								{t({ fa: "آخرین اجرا", en: "Last run" })}
							</span>
							<span className="text-zinc-700">
								{account.lastRunAt
									? relativeTime(account.lastRunAt, lang)
									: t("common.never")}
							</span>
						</div>
						<div className="flex items-center justify-between">
							<span className="text-zinc-500">
								{t({ fa: "آخرین ورود", en: "Last login" })}
							</span>
							<span className="text-zinc-700">
								{account.lastLoginAt
									? relativeTime(account.lastLoginAt, lang)
									: t("common.never")}
							</span>
						</div>
						<div className="flex flex-wrap gap-2 pt-2">
							<Link
								to="/settings"
								search={{ account: account.id }}
								className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-500"
							>
								{t("nav.settings")}
							</Link>
							<Link
								to="/targets"
								search={{ account: account.id }}
								className="rounded-lg border border-zinc-300 px-3.5 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
							>
								{t("nav.targets")}
							</Link>
						</div>
					</CardBody>
				</Card>

				<div className="space-y-6">
					<Card>
						<CardHeader
							title={t({ fa: "به‌روزرسانی رمز عبور", en: "Update password" })}
							description={t({
								fa: "رمز عبور ذخیره‌شده اینستاگرام را جایگزین کنید.",
								en: "Replace the stored Instagram password.",
							})}
						/>
						<CardBody>
							<form onSubmit={handlePassword} className="flex items-end gap-3">
								<Field
									label={t({ fa: "رمز عبور جدید", en: "New password" })}
									className="flex-1"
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
								<Button type="submit" loading={pending}>
									{t("common.save")}
								</Button>
							</form>
						</CardBody>
					</Card>

					<Card>
						<CardHeader
							title={t({ fa: "پروکسی", en: "Proxy" })}
							description={t({
								fa: "درخواست‌ها را از طریق یک پروکسی ارسال کنید.",
								en: "Route requests through a proxy.",
							})}
						/>
						<CardBody>
							<form onSubmit={handleProxy} className="flex items-end gap-3">
								<Field
									label={t({ fa: "آدرس پروکسی", en: "Proxy URL" })}
									className="flex-1"
								>
									<Input
										dir="ltr"
										value={proxy}
										onChange={(event) => setProxy(event.target.value)}
										placeholder="socks5://user:pass@host:1080"
									/>
								</Field>
								<Button type="submit" variant="outline" loading={pending}>
									{t("common.save")}
								</Button>
							</form>
						</CardBody>
					</Card>
				</div>
			</div>

			<Card>
				<CardHeader title={t({ fa: "کارهای اخیر", en: "Recent jobs" })} />
				{jobs.length === 0 ? (
					<EmptyState title={t({ fa: "هنوز کاری نیست", en: "No jobs yet" })} />
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead>
								<tr className="border-b border-zinc-100 text-start text-xs uppercase text-zinc-400">
									<th className="px-5 py-3 font-medium">
										{t({ fa: "نوع", en: "Type" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "وضعیت", en: "Status" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "پیشرفت", en: "Progress" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "ایجاد", en: "Created" })}
									</th>
									<th className="px-5 py-3 font-medium">
										{t({ fa: "خطا", en: "Error" })}
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-zinc-100">
								{jobs.map((job) => (
									<tr key={job.id}>
										<td className="px-5 py-3 text-zinc-800">
											{t(jobTypeText(job.type))}
										</td>
										<td className="px-5 py-3">
											<Badge variant={job.status}>
												{t(statusText(job.status))}
											</Badge>
										</td>
										<td className="px-5 py-3 text-zinc-600">{job.progress}%</td>
										<td className="px-5 py-3 text-zinc-500">
											{formatDateTime(job.createdAt, lang)}
										</td>
										<td className="px-5 py-3 text-xs text-red-600">
											{job.error ? job.error.slice(0, 80) : "—"}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Card>

			<Card>
				<CardHeader title={t({ fa: "منطقه خطر", en: "Danger zone" })} />
				<CardBody className="flex flex-wrap items-center justify-between gap-4">
					<p className="text-sm text-zinc-500">
						{t({
							fa: "حذف حساب، تنظیمات، اهداف، کارها و گزارش‌های آن را پاک می‌کند.",
							en: "Deleting the account removes its settings, targets, jobs and logs.",
						})}
					</p>
					<Button variant="danger" onClick={handleDelete} loading={pending}>
						{t({ fa: "حذف حساب", en: "Delete account" })}
					</Button>
				</CardBody>
			</Card>
		</div>
	);
}
