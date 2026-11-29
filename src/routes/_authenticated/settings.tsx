import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";

import { AccountPicker } from "@/components/account-picker";
import {
	Alert,
	Button,
	Card,
	CardBody,
	CardHeader,
	Checkbox,
	EmptyState,
	Field,
	Input,
	PageHeader,
} from "@/components/ui";
import type { GrowthSettings } from "@/db";
import { listAccountsFn } from "@/functions/accounts.functions";
import {
	getGrowthSettingsFn,
	saveGrowthSettingsFn,
} from "@/functions/settings.functions";
import { useI18n } from "@/lib/i18n-react";
import { useMutationAction } from "@/lib/use-mutation";
import { formatDateTime } from "@/lib/utils";
import type { AccountSummary } from "@/server/accounts.server";

export const Route = createFileRoute("/_authenticated/settings")({
	validateSearch: (search: Record<string, unknown>): { account?: string } => ({
		account: typeof search.account === "string" ? search.account : undefined,
	}),
	loaderDeps: ({ search }) => ({ account: search.account }),
	loader: async ({ deps }) => {
		const accounts = await listAccountsFn();
		const accountId =
			deps.account && accounts.some((account) => account.id === deps.account)
				? deps.account
				: accounts[0]?.id;
		const settings = accountId
			? await getGrowthSettingsFn({ data: { accountId } })
			: null;
		return { accounts, accountId, settings };
	},
	component: SettingsPage,
});

type FormState = {
	enabled: boolean;
	likeByTags: boolean;
	followByTags: boolean;
	interactByUsers: boolean;
	unfollowEnabled: boolean;
	watchStories: boolean;
	runsPerDay: number;
	likesPerDay: number;
	followsPerDay: number;
	unfollowsPerDay: number;
	commentsPerDay: number;
	storiesPerDay: number;
	interactionsPerRun: number;
	followPercentage: number;
	commentPercentage: number;
	comments: string;
	blacklistTags: string;
	ignoreUsers: string;
	dontIncludeUsers: string;
	interactUsers: string;
	minFollowers: string;
	maxFollowers: string;
	minFollowing: string;
	maxFollowing: string;
	maxPostAgeDays: string;
	skipPrivateAccounts: boolean;
	actionDelayMinSec: number;
	actionDelayMaxSec: number;
	workingHoursStart: number;
	workingHoursEnd: number;
	daysOfWeek: number[];
	timezone: string;
};

function toLines(values: string[]): string {
	return values.join("\n");
}

function fromLines(value: string): string[] {
	return value
		.split(/[\n,]/)
		.map((entry) => entry.trim())
		.filter(Boolean);
}

function buildForm(settings: GrowthSettings): FormState {
	return {
		enabled: settings.enabled,
		likeByTags: settings.likeByTags,
		followByTags: settings.followByTags,
		interactByUsers: settings.interactByUsers,
		unfollowEnabled: settings.unfollowEnabled,
		watchStories: settings.watchStories,
		runsPerDay: settings.runsPerDay,
		likesPerDay: settings.likesPerDay,
		followsPerDay: settings.followsPerDay,
		unfollowsPerDay: settings.unfollowsPerDay,
		commentsPerDay: settings.commentsPerDay,
		storiesPerDay: settings.storiesPerDay,
		interactionsPerRun: settings.interactionsPerRun,
		followPercentage: settings.followPercentage,
		commentPercentage: settings.commentPercentage,
		comments: toLines(settings.comments),
		blacklistTags: toLines(settings.blacklistTags),
		ignoreUsers: toLines(settings.ignoreUsers),
		dontIncludeUsers: toLines(settings.dontIncludeUsers),
		interactUsers: toLines(settings.interactUsers),
		minFollowers: settings.minFollowers?.toString() ?? "",
		maxFollowers: settings.maxFollowers?.toString() ?? "",
		minFollowing: settings.minFollowing?.toString() ?? "",
		maxFollowing: settings.maxFollowing?.toString() ?? "",
		maxPostAgeDays: settings.maxPostAgeDays?.toString() ?? "",
		skipPrivateAccounts: settings.skipPrivateAccounts,
		actionDelayMinSec: settings.actionDelayMinSec,
		actionDelayMaxSec: settings.actionDelayMaxSec,
		workingHoursStart: settings.workingHoursStart,
		workingHoursEnd: settings.workingHoursEnd,
		daysOfWeek: settings.daysOfWeek,
		timezone: settings.timezone,
	};
}

function numberOrNull(value: string): number | null {
	const trimmed = value.trim();
	if (trimmed === "") return null;
	const parsed = Number(trimmed);
	return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

const TEXTAREA_CLASS =
	"min-h-20 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100";

function NumberField({
	label,
	value,
	onChange,
	hint,
	min = 0,
	max,
}: {
	label: string;
	value: number;
	onChange: (value: number) => void;
	hint?: string;
	min?: number;
	max?: number;
}) {
	return (
		<Field label={label} hint={hint}>
			<Input
				type="number"
				min={min}
				max={max}
				value={value}
				onChange={(event) => onChange(Number(event.target.value))}
			/>
		</Field>
	);
}

function SettingsPage() {
	const { accounts, accountId, settings } = Route.useLoaderData();
	const navigate = useNavigate();
	const { t } = useI18n();

	if (!accountId || !settings) {
		return (
			<div className="space-y-6">
				<PageHeader title={t("nav.settings")} />
				<Card>
					<EmptyState
						title={t({
							fa: "اولین حساب را اضافه کنید",
							en: "Add an account first",
						})}
						description={t({
							fa: "تنظیمات رشد برای هر حساب اینستاگرام جداگانه پیکربندی می‌شود.",
							en: "Growth settings are configured per Instagram account.",
						})}
					/>
				</Card>
			</div>
		);
	}

	return (
		<SettingsForm
			key={accountId}
			accounts={accounts}
			accountId={accountId}
			settings={settings}
			onAccountChange={(next) =>
				navigate({ to: "/settings", search: { account: next } })
			}
		/>
	);
}

function SettingsForm({
	accounts,
	accountId,
	settings,
	onAccountChange,
}: {
	accounts: AccountSummary[];
	accountId: string;
	settings: GrowthSettings;
	onAccountChange: (accountId: string) => void;
}) {
	const saveSettings = useServerFn(saveGrowthSettingsFn);
	const { pending, error, setError, run } = useMutationAction();
	const { t, lang } = useI18n();
	const [saved, setSaved] = useState(false);
	const [form, setForm] = useState<FormState>(() => buildForm(settings));

	const weekdayLabels = [
		t({ fa: "یکشنبه", en: "Sun" }),
		t({ fa: "دوشنبه", en: "Mon" }),
		t({ fa: "سه‌شنبه", en: "Tue" }),
		t({ fa: "چهارشنبه", en: "Wed" }),
		t({ fa: "پنجشنبه", en: "Thu" }),
		t({ fa: "جمعه", en: "Fri" }),
		t({ fa: "شنبه", en: "Sat" }),
	];

	const patch = (values: Partial<FormState>) =>
		setForm((current) => ({ ...current, ...values }));

	async function handleSubmit(event: FormEvent) {
		event.preventDefault();
		setSaved(false);

		if (form.actionDelayMaxSec < form.actionDelayMinSec) {
			setError(
				t({
					fa: "حداکثر تأخیر باید بزرگ‌تر یا مساوی حداقل تأخیر باشد.",
					en: "Maximum delay must be greater than or equal to the minimum delay",
				}),
			);
			return;
		}
		if (form.daysOfWeek.length === 0) {
			setError(
				t({
					fa: "حداقل یک روز هفته را انتخاب کنید.",
					en: "Select at least one day of the week",
				}),
			);
			return;
		}

		const ok = await run(() =>
			saveSettings({
				data: {
					accountId,
					enabled: form.enabled,
					likeByTags: form.likeByTags,
					followByTags: form.followByTags,
					interactByUsers: form.interactByUsers,
					unfollowEnabled: form.unfollowEnabled,
					watchStories: form.watchStories,
					runsPerDay: form.runsPerDay,
					likesPerDay: form.likesPerDay,
					followsPerDay: form.followsPerDay,
					unfollowsPerDay: form.unfollowsPerDay,
					commentsPerDay: form.commentsPerDay,
					storiesPerDay: form.storiesPerDay,
					interactionsPerRun: form.interactionsPerRun,
					followPercentage: form.followPercentage,
					commentPercentage: form.commentPercentage,
					comments: fromLines(form.comments),
					blacklistTags: fromLines(form.blacklistTags),
					ignoreUsers: fromLines(form.ignoreUsers),
					dontIncludeUsers: fromLines(form.dontIncludeUsers),
					interactUsers: fromLines(form.interactUsers),
					minFollowers: numberOrNull(form.minFollowers),
					maxFollowers: numberOrNull(form.maxFollowers),
					minFollowing: numberOrNull(form.minFollowing),
					maxFollowing: numberOrNull(form.maxFollowing),
					maxPostAgeDays: numberOrNull(form.maxPostAgeDays),
					skipPrivateAccounts: form.skipPrivateAccounts,
					actionDelayMinSec: form.actionDelayMinSec,
					actionDelayMaxSec: form.actionDelayMaxSec,
					workingHoursStart: form.workingHoursStart,
					workingHoursEnd: form.workingHoursEnd,
					daysOfWeek: form.daysOfWeek,
					timezone: form.timezone,
				},
			}),
		);
		setSaved(ok);
	}

	const username =
		accounts.find((account) => account.id === accountId)?.username ?? "";

	return (
		<form onSubmit={handleSubmit} className="space-y-6">
			<PageHeader
				title={t("nav.settings")}
				description={t(
					{
						fa: "رفتار خودکارسازی برای @{username}",
						en: "Automation behaviour for @{username}",
					},
					{ username },
				)}
				action={
					<div className="flex items-center gap-3">
						<AccountPicker
							accounts={accounts}
							value={accountId}
							onChange={onAccountChange}
						/>
						<Button type="submit" loading={pending}>
							{t({ fa: "ذخیره تنظیمات", en: "Save settings" })}
						</Button>
					</div>
				}
			/>

			{error ? <Alert>{error}</Alert> : null}
			{saved ? (
				<Alert tone="success">
					{t({ fa: "تنظیمات ذخیره شد.", en: "Settings saved." })}
				</Alert>
			) : null}

			<Card>
				<CardHeader
					title={t({ fa: "عمومی", en: "General" })}
					description={t({
						fa: "کلید اصلی و فعالیت‌های خودکاری که انجام می‌شود.",
						en: "Master switch and the automated activities to perform.",
					})}
				/>
				<CardBody className="space-y-4">
					<Checkbox
						label={t({
							fa: "فعال کردن خودکارسازی رشد برای این حساب",
							en: "Enable growth automation for this account",
						})}
						checked={form.enabled}
						onChange={(event) => patch({ enabled: event.target.checked })}
					/>
					<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
						<Checkbox
							label={t({
								fa: "پسندیدن پست‌ها بر اساس هشتگ",
								en: "Like posts by hashtags",
							})}
							checked={form.likeByTags}
							onChange={(event) => patch({ likeByTags: event.target.checked })}
						/>
						<Checkbox
							label={t({
								fa: "دنبال کردن کاربران از هشتگ‌ها",
								en: "Follow users from hashtags",
							})}
							checked={form.followByTags}
							onChange={(event) =>
								patch({ followByTags: event.target.checked })
							}
						/>
						<Checkbox
							label={t({
								fa: "تعامل با کاربران مشخص",
								en: "Interact with specific users",
							})}
							checked={form.interactByUsers}
							onChange={(event) =>
								patch({ interactByUsers: event.target.checked })
							}
						/>
						<Checkbox
							label={t({
								fa: "لغو دنبال کردن دنبال‌نکننده‌ها",
								en: "Unfollow non-followers",
							})}
							checked={form.unfollowEnabled}
							onChange={(event) =>
								patch({ unfollowEnabled: event.target.checked })
							}
						/>
						<Checkbox
							label={t({ fa: "دیدن استوری‌ها", en: "Watch stories" })}
							checked={form.watchStories}
							onChange={(event) =>
								patch({ watchStories: event.target.checked })
							}
						/>
						<Checkbox
							label={t({
								fa: "رد کردن حساب‌های خصوصی",
								en: "Skip private accounts",
							})}
							checked={form.skipPrivateAccounts}
							onChange={(event) =>
								patch({ skipPrivateAccounts: event.target.checked })
							}
						/>
					</div>
				</CardBody>
			</Card>

			<Card>
				<CardHeader
					title={t({ fa: "بودجه روزانه", en: "Daily budget" })}
					description={t({
						fa: "حداکثر اقداماتی که زمان‌بند در طول روز پخش می‌کند.",
						en: "Maximum actions spread across the day by the scheduler.",
					})}
				/>
				<CardBody className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
					<NumberField
						label={t({ fa: "اجرا در روز", en: "Runs per day" })}
						value={form.runsPerDay}
						max={96}
						onChange={(value) => patch({ runsPerDay: value })}
					/>
					<NumberField
						label={t({ fa: "پسند در روز", en: "Likes / day" })}
						value={form.likesPerDay}
						max={2000}
						onChange={(value) => patch({ likesPerDay: value })}
					/>
					<NumberField
						label={t({ fa: "دنبال‌کردن در روز", en: "Follows / day" })}
						value={form.followsPerDay}
						max={1000}
						onChange={(value) => patch({ followsPerDay: value })}
					/>
					<NumberField
						label={t({
							fa: "لغو دنبال‌کردن در روز",
							en: "Unfollows / day",
						})}
						value={form.unfollowsPerDay}
						max={1000}
						onChange={(value) => patch({ unfollowsPerDay: value })}
					/>
					<NumberField
						label={t({ fa: "نظر در روز", en: "Comments / day" })}
						value={form.commentsPerDay}
						max={500}
						onChange={(value) => patch({ commentsPerDay: value })}
					/>
					<NumberField
						label={t({ fa: "استوری در روز", en: "Stories / day" })}
						value={form.storiesPerDay}
						max={500}
						onChange={(value) => patch({ storiesPerDay: value })}
					/>
				</CardBody>
			</Card>

			<Card>
				<CardHeader
					title={t({ fa: "رفتار هر اجرا", en: "Per-run behaviour" })}
				/>
				<CardBody className="grid gap-4 sm:grid-cols-3">
					<NumberField
						label={t({ fa: "تعامل در هر اجرا", en: "Interactions per run" })}
						value={form.interactionsPerRun}
						min={1}
						max={500}
						onChange={(value) => patch({ interactionsPerRun: value })}
					/>
					<NumberField
						label={t({ fa: "درصد دنبال‌کردن", en: "Follow percentage" })}
						hint={t({
							fa: "درصد پست‌های بازدیدشده برای دنبال کردن",
							en: "% of visited posts to follow",
						})}
						value={form.followPercentage}
						max={100}
						onChange={(value) => patch({ followPercentage: value })}
					/>
					<NumberField
						label={t({ fa: "درصد نظر", en: "Comment percentage" })}
						hint={t({
							fa: "درصد پست‌های بازدیدشده برای نظر دادن",
							en: "% of visited posts to comment",
						})}
						value={form.commentPercentage}
						max={100}
						onChange={(value) => patch({ commentPercentage: value })}
					/>
					<Field
						label={t({ fa: "قالب‌های نظر", en: "Comment templates" })}
						hint={t({
							fa: "هر خط یک مورد. InstaPy به‌صورت تصادفی انتخاب می‌کند.",
							en: "One per line. InstaPy picks randomly.",
						})}
						className="sm:col-span-3"
					>
						<textarea
							className={TEXTAREA_CLASS}
							value={form.comments}
							onChange={(event) => patch({ comments: event.target.value })}
						/>
					</Field>
				</CardBody>
			</Card>

			<Card>
				<CardHeader
					title={t({ fa: "فیلترها", en: "Filters" })}
					description={t({
						fa: "فیلترهای کیفیت مخاطب و ایمنی.",
						en: "Audience quality and safety filters.",
					})}
				/>
				<CardBody className="grid gap-4 sm:grid-cols-3">
					<Field
						label={t({ fa: "حداقل دنبال‌کننده", en: "Min followers" })}
						hint={t({
							fa: "برای بدون محدودیت خالی بگذارید",
							en: "Leave empty for no limit",
						})}
					>
						<Input
							type="number"
							value={form.minFollowers}
							onChange={(event) => patch({ minFollowers: event.target.value })}
						/>
					</Field>
					<Field label={t({ fa: "حداکثر دنبال‌کننده", en: "Max followers" })}>
						<Input
							type="number"
							value={form.maxFollowers}
							onChange={(event) => patch({ maxFollowers: event.target.value })}
						/>
					</Field>
					<Field label={t({ fa: "حداقل دنبال‌شده", en: "Min following" })}>
						<Input
							type="number"
							value={form.minFollowing}
							onChange={(event) => patch({ minFollowing: event.target.value })}
						/>
					</Field>
					<Field label={t({ fa: "حداکثر دنبال‌شده", en: "Max following" })}>
						<Input
							type="number"
							value={form.maxFollowing}
							onChange={(event) => patch({ maxFollowing: event.target.value })}
						/>
					</Field>
					<Field
						label={t({
							fa: "حداکثر عمر پست (روز)",
							en: "Max post age (days)",
						})}
					>
						<Input
							type="number"
							value={form.maxPostAgeDays}
							onChange={(event) =>
								patch({ maxPostAgeDays: event.target.value })
							}
						/>
					</Field>
					<Field
						label={t({ fa: "هشتگ‌های مسدود", en: "Blacklisted tags" })}
						hint={t({
							fa: "هر خط یک مورد، هرگز پسندیده نمی‌شود",
							en: "One per line, never liked",
						})}
					>
						<textarea
							dir="ltr"
							className={TEXTAREA_CLASS}
							value={form.blacklistTags}
							onChange={(event) => patch({ blacklistTags: event.target.value })}
						/>
					</Field>
					<Field
						label={t({
							fa: "کاربران نادیده‌گرفته‌شده",
							en: "Ignored users",
						})}
						hint={t({ fa: "هر خط یک مورد", en: "One per line" })}
					>
						<textarea
							dir="ltr"
							className={TEXTAREA_CLASS}
							value={form.ignoreUsers}
							onChange={(event) => patch({ ignoreUsers: event.target.value })}
						/>
					</Field>
					<Field
						label={t({ fa: "هرگز شامل نشود", en: "Never include" })}
						hint={t({
							fa: "دوستانی که هرگز با آن‌ها تعامل نشود",
							en: "Friends to never interact with",
						})}
					>
						<textarea
							dir="ltr"
							className={TEXTAREA_CLASS}
							value={form.dontIncludeUsers}
							onChange={(event) =>
								patch({ dontIncludeUsers: event.target.value })
							}
						/>
					</Field>
					<Field
						label={t({
							fa: "کاربران برای تعامل",
							en: "Interact-with users",
						})}
						hint={t({
							fa: "در فعالیت «تعامل با کاربران» استفاده می‌شود",
							en: "Used by the 'interact by users' activity",
						})}
					>
						<textarea
							dir="ltr"
							className={TEXTAREA_CLASS}
							value={form.interactUsers}
							onChange={(event) => patch({ interactUsers: event.target.value })}
						/>
					</Field>
				</CardBody>
			</Card>

			<Card>
				<CardHeader
					title={t({ fa: "زمان‌بندی و سرعت", en: "Schedule & pacing" })}
					description={t({
						fa: "چه زمانی ورکر می‌تواند اجرا شود و با چه سرعتی.",
						en: "When the worker may run and how fast.",
					})}
				/>
				<CardBody className="space-y-4">
					<div className="grid gap-4 sm:grid-cols-4">
						<NumberField
							label={t({ fa: "ساعت شروع", en: "Start hour" })}
							value={form.workingHoursStart}
							max={23}
							onChange={(value) => patch({ workingHoursStart: value })}
						/>
						<NumberField
							label={t({ fa: "ساعت پایان", en: "End hour" })}
							value={form.workingHoursEnd}
							max={23}
							onChange={(value) => patch({ workingHoursEnd: value })}
						/>
						<NumberField
							label={t({ fa: "حداقل تأخیر (ثانیه)", en: "Min delay (sec)" })}
							value={form.actionDelayMinSec}
							min={1}
							max={600}
							onChange={(value) => patch({ actionDelayMinSec: value })}
						/>
						<NumberField
							label={t({ fa: "حداکثر تأخیر (ثانیه)", en: "Max delay (sec)" })}
							value={form.actionDelayMaxSec}
							min={1}
							max={600}
							onChange={(value) => patch({ actionDelayMaxSec: value })}
						/>
					</div>
					<Field
						label={t({ fa: "منطقه زمانی", en: "Timezone" })}
						hint={t({
							fa: "منطقه زمانی IANA، مثلاً Europe/Berlin یا Asia/Tehran",
							en: "IANA timezone, e.g. Europe/Berlin or Asia/Tehran",
						})}
					>
						<Input
							dir="ltr"
							value={form.timezone}
							onChange={(event) => patch({ timezone: event.target.value })}
						/>
					</Field>
					<div>
						<span className="mb-1.5 block text-xs font-medium text-zinc-700">
							{t({ fa: "روزهای فعال", en: "Active days" })}
						</span>
						<div className="flex flex-wrap gap-3">
							{weekdayLabels.map((day, index) => (
								<Checkbox
									key={day}
									label={day}
									checked={form.daysOfWeek.includes(index)}
									onChange={(event) => {
										const next = event.target.checked
											? [...form.daysOfWeek, index]
											: form.daysOfWeek.filter((value) => value !== index);
										patch({ daysOfWeek: Array.from(new Set(next)).sort() });
									}}
								/>
							))}
						</div>
					</div>
					<p className="text-xs text-zinc-400">
						{t(
							{ fa: "آخرین ذخیره {date}", en: "Last saved {date}" },
							{ date: formatDateTime(settings.updatedAt, lang) },
						)}
					</p>
				</CardBody>
			</Card>

			<div className="flex justify-end">
				<Button type="submit" loading={pending}>
					{t({ fa: "ذخیره تنظیمات", en: "Save settings" })}
				</Button>
			</div>
		</form>
	);
}
