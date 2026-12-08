import Box from "@mui/material/Box";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";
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
	Grid,
	Input,
	PageHeader,
	PageStack,
	Select,
	Textarea,
} from "@/components/ui";
import type { GrowthSettings } from "@/db";
import { listAccountsFn } from "@/functions/accounts.functions";
import {
	getGrowthSettingsFn,
	saveGrowthSettingsFn,
} from "@/functions/settings.functions";
import { useI18n } from "@/lib/i18n-react";
import { useTimeZone } from "@/lib/timezone-react";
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

const DEFAULT_DM_TEMPLATE =
	"سلام 👋 این پست @{account} رو دیدم، شاید برات جالب باشه:\n{post_url}";

const DM_PREVIEW_SAMPLES = {
	account: "mahka.history",
	post_url: "https://www.instagram.com/p/CxYz123/",
	username: "commenter",
} as const;

/** Render the DM template with sample values for the settings preview. */
function renderDmPreview(template: string): string {
	let message = (template || "").trim();
	if (!message.includes("{post_url}")) {
		message = `${message}\n${DM_PREVIEW_SAMPLES.post_url}`.trim();
	}
	return message
		.replaceAll("{account}", DM_PREVIEW_SAMPLES.account)
		.replaceAll("{post_url}", DM_PREVIEW_SAMPLES.post_url)
		.replaceAll("{username}", DM_PREVIEW_SAMPLES.username);
}

type FormState = {
	enabled: boolean;
	mode: "hashtag_engagement" | "classic";
	likeByTags: boolean;
	followByTags: boolean;
	interactByUsers: boolean;
	unfollowEnabled: boolean;
	watchStories: boolean;
	hashtagTaskEnabled: boolean;
	hashtagUnfollowTaskEnabled: boolean;
	hashtagCommentsTaskEnabled: boolean;
	hashtagStoriesTaskEnabled: boolean;
	likeStories: boolean;
	hashtagRecentPostsTaskEnabled: boolean;
	useBuiltInHashtags: boolean;
	hashtagFollowFollowersTaskEnabled: boolean;
	followFollowersAccounts: number;
	followFollowersPerAccount: number;
	hashtagFollowCommentersTaskEnabled: boolean;
	followCommentersAccounts: number;
	followCommentersPerAccount: number;
	followCommentersPosts: number;
	followCommentersDays: number;
	hashtagDmCommentersTaskEnabled: boolean;
	dmCommentersAccounts: number;
	dmCommentersPerRun: number;
	dmCommentersPosts: number;
	dmCommentersDays: number;
	dmMessageTemplate: string;
	dmsPerDay: number;
	hashtagFollowBackTaskEnabled: boolean;
	followBackAmount: number;
	hashtagEngageUsersTaskEnabled: boolean;
	engageUsersAccounts: number;
	engageUsersPosts: number;
	hashtagFollowByTagsTaskEnabled: boolean;
	followByTagsCandidates: number;
	hashtagDirectCommentsTaskEnabled: boolean;
	directCommentAccounts: number;
	directCommentPostsPerRun: number;
	hashtagReplyFollowersTaskEnabled: boolean;
	replyFollowersAccounts: number;
	replyFollowersPostsPerAccount: number;
	replyFollowersPerRun: number;
	followerReplyTemplate: string;
	postsPerHashtag: number;
	candidatesPerHashtag: number;
	includeTopPosts: boolean;
	unfollowAfterDays: number;
	inactiveUnfollowEnabled: boolean;
	inactiveDays: number;
	inactiveScanLimit: number;
	replyPercentage: number;
	likeCommentsAccounts: number;
	likeCommentsPosts: number;
	likeCommentsPerPost: number;
	storyAccounts: number;
	recentPostAccounts: number;
	recentPostsPerAccount: number;
	maxLikesHourly: number;
	maxCommentsHourly: number;
	maxFollowsHourly: number;
	maxUnfollowsHourly: number;
	maxRunMinutes: number;
	minHoursBetweenRuns: number;
	chunkSize: number;
	chunkPauseMin: number;
	chunkPauseMax: number;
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
	replies: string;
	blacklistTags: string;
	ignoreUsers: string;
	dontIncludeUsers: string;
	interactUsers: string;
	minFollowers: string;
	maxFollowers: string;
	minFollowing: string;
	maxFollowing: string;
	maxFollowDifference: string;
	maxPostAgeDays: string;
	skipPrivateAccounts: boolean;
	actionDelayMinSec: number;
	actionDelayMaxSec: number;
	workingHoursStart: number;
	workingHoursEnd: number;
	daysOfWeek: number[];
	timezone: string;
};

type ActivityLevel = "low" | "balanced" | "high";

type ActivityPreset = Pick<
	FormState,
	| "maxLikesHourly"
	| "maxCommentsHourly"
	| "maxFollowsHourly"
	| "maxUnfollowsHourly"
	| "likesPerDay"
	| "commentsPerDay"
	| "followsPerDay"
	| "unfollowsPerDay"
>;

/**
 * One-click activity levels. Each preset sets the hourly safety caps and the
 * matching daily budget together; the individual fields stay editable below,
 * so a user can fine-tune one value without losing the rest.
 */
const ACTIVITY_PRESETS: Record<ActivityLevel, ActivityPreset> = {
	low: {
		maxLikesHourly: 15,
		maxCommentsHourly: 3,
		maxFollowsHourly: 6,
		maxUnfollowsHourly: 8,
		likesPerDay: 60,
		commentsPerDay: 10,
		followsPerDay: 25,
		unfollowsPerDay: 25,
	},
	balanced: {
		maxLikesHourly: 30,
		maxCommentsHourly: 8,
		maxFollowsHourly: 12,
		maxUnfollowsHourly: 12,
		likesPerDay: 150,
		commentsPerDay: 24,
		followsPerDay: 60,
		unfollowsPerDay: 40,
	},
	high: {
		maxLikesHourly: 40,
		maxCommentsHourly: 10,
		maxFollowsHourly: 18,
		maxUnfollowsHourly: 18,
		likesPerDay: 200,
		commentsPerDay: 40,
		followsPerDay: 80,
		unfollowsPerDay: 80,
	},
};

function detectActivityLevel(form: FormState): ActivityLevel | "custom" {
	for (const level of Object.keys(ACTIVITY_PRESETS) as ActivityLevel[]) {
		const preset = ACTIVITY_PRESETS[level];
		const matches =
			form.maxLikesHourly === preset.maxLikesHourly &&
			form.maxCommentsHourly === preset.maxCommentsHourly &&
			form.maxFollowsHourly === preset.maxFollowsHourly &&
			form.maxUnfollowsHourly === preset.maxUnfollowsHourly &&
			form.likesPerDay === preset.likesPerDay &&
			form.commentsPerDay === preset.commentsPerDay &&
			form.followsPerDay === preset.followsPerDay &&
			form.unfollowsPerDay === preset.unfollowsPerDay;
		if (matches) return level;
	}
	return "custom";
}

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
		mode: settings.mode,
		likeByTags: settings.likeByTags,
		followByTags: settings.followByTags,
		interactByUsers: settings.interactByUsers,
		unfollowEnabled: settings.unfollowEnabled,
		watchStories: settings.watchStories,
		hashtagTaskEnabled: settings.hashtagTaskEnabled,
		hashtagUnfollowTaskEnabled: settings.hashtagUnfollowTaskEnabled,
		hashtagCommentsTaskEnabled: settings.hashtagCommentsTaskEnabled,
		hashtagStoriesTaskEnabled: settings.hashtagStoriesTaskEnabled,
		likeStories: settings.likeStories,
		hashtagRecentPostsTaskEnabled: settings.hashtagRecentPostsTaskEnabled,
		useBuiltInHashtags: settings.useBuiltInHashtags,
		hashtagFollowFollowersTaskEnabled:
			settings.hashtagFollowFollowersTaskEnabled,
		followFollowersAccounts: settings.followFollowersAccounts,
		followFollowersPerAccount: settings.followFollowersPerAccount,
		hashtagFollowCommentersTaskEnabled:
			settings.hashtagFollowCommentersTaskEnabled,
		followCommentersAccounts: settings.followCommentersAccounts,
		followCommentersPerAccount: settings.followCommentersPerAccount,
		followCommentersPosts: settings.followCommentersPosts,
		followCommentersDays: settings.followCommentersDays,
		hashtagDmCommentersTaskEnabled: settings.hashtagDmCommentersTaskEnabled,
		dmCommentersAccounts: settings.dmCommentersAccounts,
		dmCommentersPerRun: settings.dmCommentersPerRun,
		dmCommentersPosts: settings.dmCommentersPosts,
		dmCommentersDays: settings.dmCommentersDays,
		dmMessageTemplate: settings.dmMessageTemplate,
		dmsPerDay: settings.dmsPerDay,
		hashtagFollowBackTaskEnabled: settings.hashtagFollowBackTaskEnabled,
		followBackAmount: settings.followBackAmount,
		hashtagEngageUsersTaskEnabled: settings.hashtagEngageUsersTaskEnabled,
		engageUsersAccounts: settings.engageUsersAccounts,
		engageUsersPosts: settings.engageUsersPosts,
		hashtagFollowByTagsTaskEnabled: settings.hashtagFollowByTagsTaskEnabled,
		followByTagsCandidates: settings.followByTagsCandidates,
		hashtagDirectCommentsTaskEnabled: settings.hashtagDirectCommentsTaskEnabled,
		directCommentAccounts: settings.directCommentAccounts,
		directCommentPostsPerRun: settings.directCommentPostsPerRun,
		hashtagReplyFollowersTaskEnabled: settings.hashtagReplyFollowersTaskEnabled,
		replyFollowersAccounts: settings.replyFollowersAccounts,
		replyFollowersPostsPerAccount: settings.replyFollowersPostsPerAccount,
		replyFollowersPerRun: settings.replyFollowersPerRun,
		followerReplyTemplate: settings.followerReplyTemplate,
		postsPerHashtag: settings.postsPerHashtag,
		candidatesPerHashtag: settings.candidatesPerHashtag,
		includeTopPosts: settings.includeTopPosts,
		unfollowAfterDays: settings.unfollowAfterDays,
		inactiveUnfollowEnabled: settings.inactiveUnfollowEnabled,
		inactiveDays: settings.inactiveDays,
		inactiveScanLimit: settings.inactiveScanLimit,
		replyPercentage: settings.replyPercentage,
		likeCommentsAccounts: settings.likeCommentsAccounts,
		likeCommentsPosts: settings.likeCommentsPosts,
		likeCommentsPerPost: settings.likeCommentsPerPost,
		storyAccounts: settings.storyAccounts,
		recentPostAccounts: settings.recentPostAccounts,
		recentPostsPerAccount: settings.recentPostsPerAccount,
		maxLikesHourly: settings.maxLikesHourly,
		maxCommentsHourly: settings.maxCommentsHourly,
		maxFollowsHourly: settings.maxFollowsHourly,
		maxUnfollowsHourly: settings.maxUnfollowsHourly,
		maxRunMinutes: settings.maxRunMinutes,
		minHoursBetweenRuns: settings.minHoursBetweenRuns,
		chunkSize: settings.chunkSize,
		chunkPauseMin: settings.chunkPauseMin,
		chunkPauseMax: settings.chunkPauseMax,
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
		replies: toLines(settings.replies),
		blacklistTags: toLines(settings.blacklistTags),
		ignoreUsers: toLines(settings.ignoreUsers),
		dontIncludeUsers: toLines(settings.dontIncludeUsers),
		interactUsers: toLines(settings.interactUsers),
		minFollowers: settings.minFollowers?.toString() ?? "",
		maxFollowers: settings.maxFollowers?.toString() ?? "",
		minFollowing: settings.minFollowing?.toString() ?? "",
		maxFollowing: settings.maxFollowing?.toString() ?? "",
		maxFollowDifference: settings.maxFollowDifference?.toString() ?? "",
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
			<PageStack>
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
			</PageStack>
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
	const { timeZone } = useTimeZone();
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

	const appendDmToken = (token: string) => {
		const current = form.dmMessageTemplate ?? "";
		const separator = current && !/\s$/.test(current) ? " " : "";
		patch({ dmMessageTemplate: `${current}${separator}${token}` });
	};

	const dmPreview = renderDmPreview(form.dmMessageTemplate);

	const activityLevel = detectActivityLevel(form);
	const activityLabel = (level: ActivityLevel) => {
		const preset = ACTIVITY_PRESETS[level];
		return t(
			{
				fa: "{name} — {follows} فالو و {comments} کامنت در ساعت",
				en: "{name} — {follows} follows / {comments} comments per hour",
			},
			{
				name:
					level === "low"
						? t({ fa: "کم", en: "Low" })
						: level === "balanced"
							? t({ fa: "متعادل", en: "Balanced" })
							: t({ fa: "زیاد", en: "High" }),
				follows: preset.maxFollowsHourly,
				comments: preset.maxCommentsHourly,
			},
		);
	};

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
		if (form.chunkPauseMax < form.chunkPauseMin) {
			setError(
				t({
					fa: "حداکثر مکث طولانی باید بزرگ‌تر یا مساوی حداقل آن باشد.",
					en: "The maximum long pause must be greater than or equal to the minimum",
				}),
			);
			return;
		}

		const ok = await run(() =>
			saveSettings({
				data: {
					accountId,
					enabled: form.enabled,
					mode: form.mode,
					hashtagTaskEnabled: form.hashtagTaskEnabled,
					hashtagUnfollowTaskEnabled: form.hashtagUnfollowTaskEnabled,
					hashtagCommentsTaskEnabled: form.hashtagCommentsTaskEnabled,
					hashtagStoriesTaskEnabled: form.hashtagStoriesTaskEnabled,
					likeStories: form.likeStories,
					hashtagRecentPostsTaskEnabled: form.hashtagRecentPostsTaskEnabled,
					useBuiltInHashtags: form.useBuiltInHashtags,
					hashtagFollowFollowersTaskEnabled:
						form.hashtagFollowFollowersTaskEnabled,
					followFollowersAccounts: form.followFollowersAccounts,
					followFollowersPerAccount: form.followFollowersPerAccount,
					hashtagFollowCommentersTaskEnabled:
						form.hashtagFollowCommentersTaskEnabled,
					followCommentersAccounts: form.followCommentersAccounts,
					followCommentersPerAccount: form.followCommentersPerAccount,
					followCommentersPosts: form.followCommentersPosts,
					followCommentersDays: form.followCommentersDays,
					hashtagDmCommentersTaskEnabled: form.hashtagDmCommentersTaskEnabled,
					dmCommentersAccounts: form.dmCommentersAccounts,
					dmCommentersPerRun: form.dmCommentersPerRun,
					dmCommentersPosts: form.dmCommentersPosts,
					dmCommentersDays: form.dmCommentersDays,
					dmMessageTemplate: form.dmMessageTemplate,
					dmsPerDay: form.dmsPerDay,
					hashtagFollowBackTaskEnabled: form.hashtagFollowBackTaskEnabled,
					followBackAmount: form.followBackAmount,
					hashtagEngageUsersTaskEnabled: form.hashtagEngageUsersTaskEnabled,
					engageUsersAccounts: form.engageUsersAccounts,
					engageUsersPosts: form.engageUsersPosts,
					hashtagFollowByTagsTaskEnabled: form.hashtagFollowByTagsTaskEnabled,
					followByTagsCandidates: form.followByTagsCandidates,
					hashtagDirectCommentsTaskEnabled:
						form.hashtagDirectCommentsTaskEnabled,
					directCommentAccounts: form.directCommentAccounts,
					directCommentPostsPerRun: form.directCommentPostsPerRun,
					hashtagReplyFollowersTaskEnabled:
						form.hashtagReplyFollowersTaskEnabled,
					replyFollowersAccounts: form.replyFollowersAccounts,
					replyFollowersPostsPerAccount: form.replyFollowersPostsPerAccount,
					replyFollowersPerRun: form.replyFollowersPerRun,
					followerReplyTemplate: form.followerReplyTemplate,
					postsPerHashtag: form.postsPerHashtag,
					candidatesPerHashtag: form.candidatesPerHashtag,
					includeTopPosts: form.includeTopPosts,
					unfollowAfterDays: form.unfollowAfterDays,
					inactiveUnfollowEnabled: form.inactiveUnfollowEnabled,
					inactiveDays: form.inactiveDays,
					inactiveScanLimit: form.inactiveScanLimit,
					replyPercentage: form.replyPercentage,
					likeCommentsAccounts: form.likeCommentsAccounts,
					likeCommentsPosts: form.likeCommentsPosts,
					likeCommentsPerPost: form.likeCommentsPerPost,
					storyAccounts: form.storyAccounts,
					recentPostAccounts: form.recentPostAccounts,
					recentPostsPerAccount: form.recentPostsPerAccount,
					maxLikesHourly: form.maxLikesHourly,
					maxCommentsHourly: form.maxCommentsHourly,
					maxFollowsHourly: form.maxFollowsHourly,
					maxUnfollowsHourly: form.maxUnfollowsHourly,
					maxRunMinutes: form.maxRunMinutes,
					minHoursBetweenRuns: form.minHoursBetweenRuns,
					chunkSize: form.chunkSize,
					chunkPauseMin: form.chunkPauseMin,
					chunkPauseMax: form.chunkPauseMax,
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
					replies: fromLines(form.replies),
					blacklistTags: fromLines(form.blacklistTags),
					ignoreUsers: fromLines(form.ignoreUsers),
					dontIncludeUsers: fromLines(form.dontIncludeUsers),
					interactUsers: fromLines(form.interactUsers),
					minFollowers: numberOrNull(form.minFollowers),
					maxFollowers: numberOrNull(form.maxFollowers),
					minFollowing: numberOrNull(form.minFollowing),
					maxFollowing: numberOrNull(form.maxFollowing),
					maxFollowDifference: numberOrNull(form.maxFollowDifference),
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
		<form onSubmit={handleSubmit}>
			<PageStack>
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
						<Stack
							direction="row"
							spacing={1.5}
							sx={{ alignItems: "center", flexWrap: "wrap" }}
						>
							<AccountPicker
								accounts={accounts}
								value={accountId}
								onChange={onAccountChange}
							/>
							<Button type="submit" loading={pending}>
								{t({ fa: "ذخیره تنظیمات", en: "Save settings" })}
							</Button>
						</Stack>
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
						title={t({ fa: "حالت خودکارسازی", en: "Automation mode" })}
						description={t({
							fa: "موتور اجرای کارهای رشد را انتخاب کنید. حالت پیش‌فرض بر پایه اسکریپت hashtag_engagement است.",
							en: "Choose the growth engine. The default mode is based on the hashtag_engagement script.",
						})}
					/>
					<CardBody>
						<Field
							label={t({ fa: "حالت", en: "Mode" })}
							hint={t({
								fa: "حالت پیش‌فرض از منطق hashtag_engagement.py استفاده می‌کند. حالت کلاسیک همان فازهای قبلی InstaPy است.",
								en: "The default mode uses hashtag_engagement.py logic. Classic mode keeps the previous InstaPy phases.",
							})}
						>
							<Select
								value={form.mode}
								onChange={(event) =>
									patch({
										mode: event.target.value as FormState["mode"],
									})
								}
							>
								<option value="hashtag_engagement">
									{t({
										fa: "پیش‌فرض — تعامل با هشتگ",
										en: "Default — Hashtag engagement",
									})}
								</option>
								<option value="classic">
									{t({
										fa: "کلاسیک — فازهای InstaPy",
										en: "Classic — InstaPy phases",
									})}
								</option>
							</Select>
						</Field>
					</CardBody>
				</Card>

				<Card>
					<CardHeader
						title={t({ fa: "عمومی", en: "General" })}
						description={t({
							fa: "کلید اصلی و فعالیت‌های خودکاری که انجام می‌شود.",
							en: "Master switch and the automated activities to perform.",
						})}
					/>
					<CardBody>
						<Stack spacing={2}>
							{accounts.find((account) => account.id === accountId)?.status ===
							"paused" ? (
								<Alert tone="info">
									{t({
										fa: "این حساب متوقف است. با فعال کردن کلید زیر یا زدن «ادامه رشد» در صفحه حساب، رشد زمان‌بندی‌شده از سر گرفته می‌شود.",
										en: "This account is paused. Turning on the switch below, or pressing “Resume growth” on the account page, resumes scheduled growth.",
									})}
								</Alert>
							) : null}
							<Checkbox
								label={t({
									fa: "فعال کردن خودکارسازی رشد برای این حساب",
									en: "Enable growth automation for this account",
								})}
								checked={form.enabled}
								onChange={(event) => patch({ enabled: event.target.checked })}
							/>
							{form.mode === "hashtag_engagement" ? (
								<Box
									sx={{
										display: "grid",
										gap: 1.5,
										gridTemplateColumns: {
											xs: "1fr",
											sm: "repeat(2, minmax(0, 1fr))",
											lg: "repeat(3, minmax(0, 1fr))",
										},
									}}
								>
									<Checkbox
										label={t({
											fa: "کار هشتگ‌ها (لایک، کامنت، فالو)",
											en: "Hashtag task (like, comment, follow)",
										})}
										checked={form.hashtagTaskEnabled}
										onChange={(event) =>
											patch({ hashtagTaskEnabled: event.target.checked })
										}
									/>
									<Checkbox
										label={t({
											fa: "کار لغو دنبال کردن دنبال‌نکننده‌ها",
											en: "Unfollow task",
										})}
										checked={form.hashtagUnfollowTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagUnfollowTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار لایک و پاسخ به کامنت‌ها",
											en: "Comment likes & replies task",
										})}
										checked={form.hashtagCommentsTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagCommentsTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار دیدن استوری‌ها",
											en: "Stories task",
										})}
										checked={form.hashtagStoriesTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagStoriesTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "لایک کردن استوری‌های دیده‌شده",
											en: "Like watched stories",
										})}
										checked={form.likeStories}
										onChange={(event) =>
											patch({ likeStories: event.target.checked })
										}
									/>
									<Checkbox
										label={t({
											fa: "کار لایک پست‌های اخیر (یک‌درمیان)",
											en: "Recent post likes (every other post)",
										})}
										checked={form.hashtagRecentPostsTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagRecentPostsTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "افزودن فهرست هشتگ‌های داخلی اسکریپت",
											en: "Include the script's built-in hashtag list",
										})}
										checked={form.useBuiltInHashtags}
										onChange={(event) =>
											patch({ useBuiltInHashtags: event.target.checked })
										}
									/>
									<Checkbox
										label={t({
											fa: "کار دنبال کردن دنبال‌کنندگان اهداف",
											en: "Follow target followers task",
										})}
										checked={form.hashtagFollowFollowersTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagFollowFollowersTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار دنبال کردن کامنت‌گذاران اهداف",
											en: "Follow target commenters task",
										})}
										checked={form.hashtagFollowCommentersTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagFollowCommentersTaskEnabled:
													event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار فالو بک دنبال‌کنندگان جدید",
											en: "Follow back new followers task",
										})}
										checked={form.hashtagFollowBackTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagFollowBackTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار تعامل با کاربران هدف",
											en: "Engage target users task",
										})}
										checked={form.hashtagEngageUsersTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagEngageUsersTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار دنبال کردن از هشتگ‌ها",
											en: "Follow from hashtags task",
										})}
										checked={form.hashtagFollowByTagsTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagFollowByTagsTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار کامنت مستقیم روی پست‌ها",
											en: "Direct comment task",
										})}
										checked={form.hashtagDirectCommentsTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagDirectCommentsTaskEnabled: event.target.checked,
											})
										}
									/>
									<Checkbox
										label={t({
											fa: "کار پاسخ به پست دنبال‌کنندگان",
											en: "Reply to followers' posts task",
										})}
										checked={form.hashtagReplyFollowersTaskEnabled}
										onChange={(event) =>
											patch({
												hashtagReplyFollowersTaskEnabled: event.target.checked,
											})
										}
									/>
								</Box>
							) : (
								<Box
									sx={{
										display: "grid",
										gap: 1.5,
										gridTemplateColumns: {
											xs: "1fr",
											sm: "repeat(2, minmax(0, 1fr))",
											lg: "repeat(3, minmax(0, 1fr))",
										},
									}}
								>
									<Checkbox
										label={t({
											fa: "پسندیدن پست‌ها بر اساس هشتگ",
											en: "Like posts by hashtags",
										})}
										checked={form.likeByTags}
										onChange={(event) =>
											patch({ likeByTags: event.target.checked })
										}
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
								</Box>
							)}
						</Stack>
					</CardBody>
				</Card>

				<Card>
					<CardHeader
						title={t({ fa: "لغو دنبال کردن", en: "Unfollowing" })}
						description={t({
							fa: "قواعد حذف حساب‌هایی که دنبال می‌کنید. این تنظیمات در هر دو حالت رشد اعمال می‌شوند.",
							en: "Rules for removing accounts you follow. These apply to both growth modes.",
						})}
					/>
					<CardBody>
						<Stack spacing={3}>
							<Grid columns={3}>
								<NumberField
									label={t({
										fa: "لغو فالو پس از چند روز",
										en: "Unfollow non-followers after (days)",
									})}
									hint={t({
										fa: "حساب‌هایی که این تعداد روز دنبالشان کرده‌اید و دنبال شما نکرده‌اند حذف می‌شوند. صفر این قاعده را خاموش می‌کند.",
										en: "Accounts you have followed this long who never followed back are removed. Zero disables the rule.",
									})}
									value={form.unfollowAfterDays}
									max={365}
									onChange={(value) => patch({ unfollowAfterDays: value })}
								/>
								<NumberField
									label={t({
										fa: "غیرفعال پس از چند روز",
										en: "Inactive after (days)",
									})}
									hint={t({
										fa: "حسابی که آخرین پستش قدیمی‌تر از این باشد غیرفعال محسوب می‌شود.",
										en: "An account whose newest post is older than this is considered inactive.",
									})}
									value={form.inactiveDays}
									min={1}
									max={3650}
									onChange={(value) => patch({ inactiveDays: value })}
								/>
								<NumberField
									label={t({
										fa: "بررسی در هر اجرا",
										en: "Scan per run",
									})}
									hint={t({
										fa: "تعداد حساب‌هایی که در هر اجرا برای تشخیص غیرفعال بودن بررسی می‌شوند.",
										en: "How many followed accounts are checked for inactivity each run.",
									})}
									value={form.inactiveScanLimit}
									min={1}
									max={500}
									onChange={(value) => patch({ inactiveScanLimit: value })}
								/>
							</Grid>
							<Checkbox
								label={t({
									fa: "لغو دنبال کردن حساب‌های غیرفعال",
									en: "Unfollow inactive accounts",
								})}
								checked={form.inactiveUnfollowEnabled}
								onChange={(event) =>
									patch({ inactiveUnfollowEnabled: event.target.checked })
								}
							/>
							<Typography variant="body2" color="text.secondary">
								{t({
									fa: "هر اجرا بخشی از حساب‌هایی را که Growly دنبال کرده بررسی می‌کند و آن‌هایی را که مدت‌ها پست نگذاشته‌اند، با رعایت سقف آنفالو در روز و ساعت حذف می‌کند.",
									en: "Each run checks a slice of the accounts Growly followed and removes those that stopped posting, while respecting the hourly and daily unfollow caps.",
								})}
							</Typography>
						</Stack>
					</CardBody>
				</Card>

				{form.mode === "hashtag_engagement" ? (
					<Card>
						<CardHeader
							title={t({
								fa: "تعامل با هشتگ",
								en: "Hashtag engagement",
							})}
							description={t({
								fa: "کنترل‌های اسکریپت hashtag_engagement: نرخ اقدام، تسک‌های اضافی، سقف‌های ایمنی و فاصله بین اجراها.",
								en: "hashtag_engagement controls: action rates, extra tasks, safety caps and run spacing.",
							})}
						/>
						<CardBody>
							<Stack spacing={3}>
								<Grid columns={3}>
									<NumberField
										label={t({
											fa: "پست در هر هشتگ",
											en: "Posts per hashtag",
										})}
										value={form.postsPerHashtag}
										min={1}
										max={10}
										onChange={(value) => patch({ postsPerHashtag: value })}
									/>
									<NumberField
										label={t({
											fa: "کاندید در هر هشتگ",
											en: "Candidates per hashtag",
										})}
										value={form.candidatesPerHashtag}
										min={1}
										max={50}
										onChange={(value) => patch({ candidatesPerHashtag: value })}
									/>
									<NumberField
										label={t({ fa: "درصد دنبال‌کردن", en: "Follow percentage" })}
										value={form.followPercentage}
										max={100}
										onChange={(value) => patch({ followPercentage: value })}
									/>
									<NumberField
										label={t({ fa: "درصد نظر", en: "Comment percentage" })}
										value={form.commentPercentage}
										max={100}
										onChange={(value) => patch({ commentPercentage: value })}
									/>
									<NumberField
										label={t({ fa: "درصد پاسخ", en: "Reply percentage" })}
										value={form.replyPercentage}
										max={100}
										onChange={(value) => patch({ replyPercentage: value })}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های لایک کامنت",
											en: "Comment-like accounts",
										})}
										value={form.likeCommentsAccounts}
										max={10}
										onChange={(value) => patch({ likeCommentsAccounts: value })}
									/>
									<NumberField
										label={t({
											fa: "پست‌های بررسی‌شده هر حساب",
											en: "Posts per account",
										})}
										value={form.likeCommentsPosts}
										max={3}
										onChange={(value) => patch({ likeCommentsPosts: value })}
									/>
									<NumberField
										label={t({
											fa: "کامنت لایک‌شده در هر پست",
											en: "Comments liked per post",
										})}
										value={form.likeCommentsPerPost}
										max={5}
										onChange={(value) => patch({ likeCommentsPerPost: value })}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های استوری",
											en: "Story accounts",
										})}
										value={form.storyAccounts}
										max={20}
										onChange={(value) => patch({ storyAccounts: value })}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های پست اخیر",
											en: "Recent-post accounts",
										})}
										value={form.recentPostAccounts}
										max={20}
										onChange={(value) => patch({ recentPostAccounts: value })}
									/>
									<NumberField
										label={t({
											fa: "لایک یک‌درمیان در هر حساب",
											en: "Alternating likes per account",
										})}
										value={form.recentPostsPerAccount}
										max={10}
										onChange={(value) =>
											patch({ recentPostsPerAccount: value })
										}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های هدف برای دنبال‌کردن دنبال‌کنندگان",
											en: "Follow-followers target accounts",
										})}
										value={form.followFollowersAccounts}
										max={10}
										onChange={(value) =>
											patch({ followFollowersAccounts: value })
										}
									/>
									<NumberField
										label={t({
											fa: "دنبال‌کردن از هر حساب هدف",
											en: "Follows per target account",
										})}
										value={form.followFollowersPerAccount}
										max={50}
										onChange={(value) =>
											patch({ followFollowersPerAccount: value })
										}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های هدف برای کامنت‌گذاران",
											en: "Follow-commenters target accounts",
										})}
										value={form.followCommentersAccounts}
										max={10}
										onChange={(value) =>
											patch({ followCommentersAccounts: value })
										}
									/>
									<NumberField
										label={t({
											fa: "دنبال‌کردن کامنت‌گذار از هر حساب",
											en: "Follows per commenter account",
										})}
										value={form.followCommentersPerAccount}
										max={50}
										onChange={(value) =>
											patch({ followCommentersPerAccount: value })
										}
									/>
									<NumberField
										label={t({
											fa: "پست‌های بررسی‌شده در هر حساب",
											en: "Posts scanned per account",
										})}
										value={form.followCommentersPosts}
										min={1}
										max={10}
										onChange={(value) =>
											patch({ followCommentersPosts: value })
										}
									/>
									<NumberField
										label={t({
											fa: "بازه زمانی بررسی کامنت‌ها (روز)",
											en: "Comment look-back (days)",
										})}
										value={form.followCommentersDays}
										min={1}
										max={3650}
										onChange={(value) => patch({ followCommentersDays: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر فالو بک در هر اجرا",
											en: "Follow-backs per run",
										})}
										value={form.followBackAmount}
										max={50}
										onChange={(value) => patch({ followBackAmount: value })}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های هدف برای تعامل",
											en: "Engage target accounts",
										})}
										value={form.engageUsersAccounts}
										max={20}
										onChange={(value) => patch({ engageUsersAccounts: value })}
									/>
									<NumberField
										label={t({
											fa: "پست‌های هر حساب هدف",
											en: "Posts per target account",
										})}
										value={form.engageUsersPosts}
										min={1}
										max={10}
										onChange={(value) => patch({ engageUsersPosts: value })}
									/>
									<NumberField
										label={t({
											fa: "کاندید فالو از هر هشتگ",
											en: "Follow-by-tag candidates",
										})}
										value={form.followByTagsCandidates}
										min={1}
										max={50}
										onChange={(value) =>
											patch({ followByTagsCandidates: value })
										}
									/>
									<NumberField
										label={t({
											fa: "حساب‌های هدف برای کامنت",
											en: "Direct comment accounts",
										})}
										value={form.directCommentAccounts}
										max={20}
										onChange={(value) =>
											patch({ directCommentAccounts: value })
										}
									/>
									<NumberField
										label={t({
											fa: "کامنت مستقیم در هر اجرا",
											en: "Direct comments per run",
										})}
										value={form.directCommentPostsPerRun}
										max={50}
										onChange={(value) =>
											patch({ directCommentPostsPerRun: value })
										}
									/>
									<NumberField
										label={t({
											fa: "دنبال‌کننده برای پاسخ در هر اجرا",
											en: "Followers to reply to per run",
										})}
										value={form.replyFollowersAccounts}
										max={20}
										onChange={(value) =>
											patch({ replyFollowersAccounts: value })
										}
									/>
									<NumberField
										label={t({
											fa: "پست‌های هر دنبال‌کننده",
											en: "Posts per follower",
										})}
										value={form.replyFollowersPostsPerAccount}
										min={0}
										max={5}
										onChange={(value) =>
											patch({ replyFollowersPostsPerAccount: value })
										}
									/>
									<NumberField
										label={t({
											fa: "حداکثر پاسخ در هر اجرا",
											en: "Follower replies per run",
										})}
										value={form.replyFollowersPerRun}
										max={20}
										onChange={(value) => patch({ replyFollowersPerRun: value })}
									/>
									<Box sx={{ gridColumn: { sm: "span 2", lg: "span 3" } }}>
										<Field
											label={t({
												fa: "سطح فعالیت",
												en: "Activity level",
											})}
											hint={t({
												fa: "یک سطح انتخاب کنید تا سقف‌های ساعتی و روزانه با هم تنظیم شوند. بعد از انتخاب، هر عدد را می‌توانید دستی تغییر دهید.",
												en: "Pick a level to set the hourly and daily caps together. After that you can still edit any number below.",
											})}
										>
											<Select
												value={activityLevel}
												onChange={(event) => {
													const level = event.target.value as
														| ActivityLevel
														| "custom";
													if (level !== "custom") {
														patch(ACTIVITY_PRESETS[level]);
													}
												}}
											>
												<option value="low">{activityLabel("low")}</option>
												<option value="balanced">
													{activityLabel("balanced")}
												</option>
												<option value="high">{activityLabel("high")}</option>
												{activityLevel === "custom" ? (
													<option value="custom">
														{t({ fa: "سفارشی", en: "Custom" })}
													</option>
												) : null}
											</Select>
										</Field>
									</Box>
									<NumberField
										label={t({
											fa: "حداکثر لایک در ساعت",
											en: "Max likes per hour",
										})}
										value={form.maxLikesHourly}
										min={1}
										max={50}
										onChange={(value) => patch({ maxLikesHourly: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر کامنت در ساعت",
											en: "Max comments per hour",
										})}
										value={form.maxCommentsHourly}
										min={1}
										max={12}
										onChange={(value) => patch({ maxCommentsHourly: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر فالو در ساعت",
											en: "Max follows per hour",
										})}
										value={form.maxFollowsHourly}
										min={1}
										max={20}
										onChange={(value) => patch({ maxFollowsHourly: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر آنفالو در ساعت",
											en: "Max unfollows per hour",
										})}
										value={form.maxUnfollowsHourly}
										min={1}
										max={20}
										onChange={(value) => patch({ maxUnfollowsHourly: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر زمان اجرا (دقیقه)",
											en: "Max run time (min)",
										})}
										value={form.maxRunMinutes}
										min={1}
										max={240}
										onChange={(value) => patch({ maxRunMinutes: value })}
									/>
									<NumberField
										label={t({
											fa: "فاصله بین اجراها (ساعت)",
											en: "Cooldown (hours)",
										})}
										value={form.minHoursBetweenRuns}
										max={168}
										onChange={(value) => patch({ minHoursBetweenRuns: value })}
									/>
									<NumberField
										label={t({
											fa: "هشتگ در هر گروه",
											en: "Hashtags per group",
										})}
										value={form.chunkSize}
										min={1}
										max={50}
										onChange={(value) => patch({ chunkSize: value })}
									/>
									<NumberField
										label={t({
											fa: "حداقل مکث گروه (دقیقه)",
											en: "Min group pause (min)",
										})}
										value={form.chunkPauseMin}
										max={120}
										onChange={(value) => patch({ chunkPauseMin: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر مکث گروه (دقیقه)",
											en: "Max group pause (min)",
										})}
										value={form.chunkPauseMax}
										max={120}
										onChange={(value) => patch({ chunkPauseMax: value })}
									/>
								</Grid>
								<Checkbox
									label={t({
										fa: "تبادل با پست‌های برتر هشتگ هم انجام شود",
										en: "Include top posts from hashtags",
									})}
									checked={form.includeTopPosts}
									onChange={(event) =>
										patch({ includeTopPosts: event.target.checked })
									}
								/>
								<Field
									label={t({ fa: "پاسخ‌های آماده", en: "Reply templates" })}
									hint={t({
										fa: "هر خط یک مورد؛ برای پاسخ به کامنت‌های لایک‌شده استفاده می‌شود.",
										en: "One per line; used when replying to liked comments.",
									})}
								>
									<Textarea
										value={form.replies}
										onChange={(event) => patch({ replies: event.target.value })}
									/>
								</Field>
								<Field
									label={t({
										fa: "متن پاسخ به پست دنبال‌کنندگان",
										en: "Follower reply template",
									})}
									hint={t({
										fa: "هر خط یک پاسخ؛ {username} با نام دنبال‌کننده جایگزین می‌شود. برای هر پست فقط یک پاسخ ارسال می‌شود.",
										en: "One reply per line; {username} becomes the follower's name. Each post gets one reply.",
									})}
								>
									<Textarea
										value={form.followerReplyTemplate}
										onChange={(event) =>
											patch({ followerReplyTemplate: event.target.value })
										}
										dir="auto"
									/>
								</Field>
							</Stack>
						</CardBody>
					</Card>
				) : null}

				{form.mode === "hashtag_engagement" ? (
					<Card>
						<CardHeader
							title={t({
								fa: "پیام مستقیم به کامنت‌گذاران",
								en: "Direct messages to commenters",
							})}
							description={t({
								fa: "متنی را که برای کامنت‌گذاران پست‌های هدف ارسال می‌شود ویرایش کنید. هر پیام به یک پست تصادفی از همان صفحه اشاره می‌کند.",
								en: "Edit the message sent to people who comment on target posts. Each message references a random post from the same page.",
							})}
							action={
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() =>
										patch({ dmMessageTemplate: DEFAULT_DM_TEMPLATE })
									}
								>
									{t({ fa: "بازگردانی پیش‌فرض", en: "Reset to default" })}
								</Button>
							}
						/>
						<CardBody>
							<Stack spacing={3}>
								<Checkbox
									label={t({
										fa: "ارسال پیام مستقیم به کامنت‌گذاران فعال باشد",
										en: "Send direct messages to commenters",
									})}
									checked={form.hashtagDmCommentersTaskEnabled}
									onChange={(event) =>
										patch({
											hashtagDmCommentersTaskEnabled: event.target.checked,
										})
									}
								/>
								<Field
									label={t({
										fa: "متن پیام مستقیم",
										en: "Direct message template",
									})}
									hint={t({
										fa: "از {account} برای نام صفحه هدف، {post_url} برای لینک پست تصادفی و {username} برای نام گیرنده استفاده کنید.",
										en: "Use {account} for the target page, {post_url} for the random post link and {username} for the recipient.",
									})}
								>
									<Textarea
										value={form.dmMessageTemplate}
										onChange={(event) =>
											patch({ dmMessageTemplate: event.target.value })
										}
										dir="auto"
									/>
								</Field>
								<Box
									sx={{
										display: "flex",
										flexWrap: "wrap",
										gap: 1,
										alignItems: "center",
									}}
								>
									<Typography variant="caption" color="text.secondary">
										{t({ fa: "درج متغیر:", en: "Insert variable:" })}
									</Typography>
									{(
										[
											{ token: "{account}", fa: "صفحه هدف", en: "Target page" },
											{ token: "{post_url}", fa: "لینک پست", en: "Post link" },
											{ token: "{username}", fa: "گیرنده", en: "Recipient" },
										] as const
									).map((item) => (
										<Button
											key={item.token}
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => appendDmToken(item.token)}
										>
											{`${item.token} — ${t({ fa: item.fa, en: item.en })}`}
										</Button>
									))}
								</Box>
								<Box>
									<Typography
										variant="caption"
										color="text.secondary"
										sx={{ display: "block", mb: 0.75 }}
									>
										{t({ fa: "پیش‌نمایش پیام", en: "Message preview" })}
									</Typography>
									<Box
										sx={{
											whiteSpace: "pre-wrap",
											wordBreak: "break-word",
											border: 1,
											borderColor: "divider",
											borderRadius: 1,
											bgcolor: "action.hover",
											p: 1.5,
											fontSize: 13,
											lineHeight: 1.7,
										}}
										dir="auto"
									>
										{dmPreview}
									</Box>
								</Box>
								<Grid columns={3}>
									<NumberField
										label={t({
											fa: "حساب‌های هدف برای پیام مستقیم",
											en: "DM target accounts",
										})}
										value={form.dmCommentersAccounts}
										max={10}
										onChange={(value) => patch({ dmCommentersAccounts: value })}
									/>
									<NumberField
										label={t({
											fa: "پیام مستقیم در هر اجرا",
											en: "DMs per run",
										})}
										value={form.dmCommentersPerRun}
										max={20}
										onChange={(value) => patch({ dmCommentersPerRun: value })}
									/>
									<NumberField
										label={t({
											fa: "پست‌های بررسی‌شده برای پیام مستقیم",
											en: "Posts scanned for DMs",
										})}
										value={form.dmCommentersPosts}
										min={1}
										max={10}
										onChange={(value) => patch({ dmCommentersPosts: value })}
									/>
									<NumberField
										label={t({
											fa: "بازه زمانی کامنت‌های پیام مستقیم (روز)",
											en: "DM comment look-back (days)",
										})}
										value={form.dmCommentersDays}
										min={1}
										max={3650}
										onChange={(value) => patch({ dmCommentersDays: value })}
									/>
									<NumberField
										label={t({
											fa: "حداکثر پیام مستقیم در روز",
											en: "Maximum DMs per day",
										})}
										value={form.dmsPerDay}
										max={200}
										onChange={(value) => patch({ dmsPerDay: value })}
									/>
								</Grid>
							</Stack>
						</CardBody>
					</Card>
				) : null}

				<Card>
					<CardHeader
						title={t({ fa: "بودجه روزانه", en: "Daily budget" })}
						description={t({
							fa: "حداکثر اقداماتی که زمان‌بند در طول روز پخش می‌کند.",
							en: "Maximum actions spread across the day by the scheduler.",
						})}
					/>
					<CardBody>
						<Box
							sx={{
								display: "grid",
								gap: 2,
								gridTemplateColumns: {
									xs: "1fr",
									sm: "repeat(3, minmax(0, 1fr))",
									lg: "repeat(6, minmax(0, 1fr))",
								},
							}}
						>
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
						</Box>
					</CardBody>
				</Card>

				<Card>
					<CardHeader
						title={t({ fa: "رفتار هر اجرا", en: "Per-run behaviour" })}
					/>
					<CardBody>
						<Grid columns={3}>
							<NumberField
								label={t({
									fa: "تعامل در هر اجرا",
									en: "Interactions per run",
								})}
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
							<Box sx={{ gridColumn: { sm: "span 2", lg: "span 3" } }}>
								<Field
									label={t({ fa: "قالب‌های نظر", en: "Comment templates" })}
									hint={t({
										fa: "هر خط یک مورد. InstaPy به‌صورت تصادفی انتخاب می‌کند.",
										en: "One per line. InstaPy picks randomly.",
									})}
								>
									<Textarea
										value={form.comments}
										onChange={(event) =>
											patch({ comments: event.target.value })
										}
									/>
								</Field>
							</Box>
						</Grid>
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
					<CardBody>
						<Grid columns={3}>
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
									onChange={(event) =>
										patch({ minFollowers: event.target.value })
									}
								/>
							</Field>
							<Field
								label={t({ fa: "حداکثر دنبال‌کننده", en: "Max followers" })}
							>
								<Input
									type="number"
									value={form.maxFollowers}
									onChange={(event) =>
										patch({ maxFollowers: event.target.value })
									}
								/>
							</Field>
							<Field label={t({ fa: "حداقل دنبال‌شده", en: "Min following" })}>
								<Input
									type="number"
									value={form.minFollowing}
									onChange={(event) =>
										patch({ minFollowing: event.target.value })
									}
								/>
							</Field>
							<Field label={t({ fa: "حداکثر دنبال‌شده", en: "Max following" })}>
								<Input
									type="number"
									value={form.maxFollowing}
									onChange={(event) =>
										patch({ maxFollowing: event.target.value })
									}
								/>
							</Field>
							<Field
								label={t({
									fa: "حداکثر اختلاف دنبال‌شده و دنبال‌کننده",
									en: "Max follower/following difference",
								})}
								hint={t({
									fa: "فقط حساب‌هایی فالو می‌شوند که اختلاف دنبال‌شده و دنبال‌کننده‌شان از این عدد بیشتر نباشد. برای غیرفعال‌کردن خالی بگذارید.",
									en: "Only follow accounts whose follower and following counts differ by at most this. Leave empty to disable.",
								})}
							>
								<Input
									type="number"
									value={form.maxFollowDifference}
									onChange={(event) =>
										patch({ maxFollowDifference: event.target.value })
									}
									placeholder="300"
								/>
							</Field>
							<Field
								label={t({
									fa: "حداکثر عمر پست (روز)",
									en: "Max post age (days)",
								})}
								hint={t({
									fa: "پست‌های قدیمی‌تر نادیده گرفته می‌شوند؛ خالی یعنی ۱۴ روز.",
									en: "Older posts are skipped; empty uses 14 days.",
								})}
							>
								<Input
									type="number"
									value={form.maxPostAgeDays}
									onChange={(event) =>
										patch({ maxPostAgeDays: event.target.value })
									}
									placeholder="7"
								/>
							</Field>
							<Field
								label={t({ fa: "هشتگ‌های مسدود", en: "Blacklisted tags" })}
								hint={t({
									fa: "هر خط یک مورد، هرگز پسندیده نمی‌شود",
									en: "One per line, never liked",
								})}
							>
								<Textarea
									dir="ltr"
									value={form.blacklistTags}
									onChange={(event) =>
										patch({ blacklistTags: event.target.value })
									}
								/>
							</Field>
							<Field
								label={t({
									fa: "کاربران نادیده‌گرفته‌شده",
									en: "Ignored users",
								})}
								hint={t({ fa: "هر خط یک مورد", en: "One per line" })}
							>
								<Textarea
									dir="ltr"
									value={form.ignoreUsers}
									onChange={(event) =>
										patch({ ignoreUsers: event.target.value })
									}
								/>
							</Field>
							<Field
								label={t({ fa: "هرگز شامل نشود", en: "Never include" })}
								hint={t({
									fa: "دوستانی که هرگز با آن‌ها تعامل نشود",
									en: "Friends to never interact with",
								})}
							>
								<Textarea
									dir="ltr"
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
								<Textarea
									dir="ltr"
									value={form.interactUsers}
									onChange={(event) =>
										patch({ interactUsers: event.target.value })
									}
								/>
							</Field>
						</Grid>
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
					<CardBody>
						<Stack spacing={2}>
							<Grid columns={4}>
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
									label={t({
										fa: "حداقل تأخیر (ثانیه)",
										en: "Min delay (sec)",
									})}
									hint={t({
										fa: "شامل لایک، لایک کامنت، لایک استوری، کامنت، فالو و آنفالو",
										en: "Applies to likes, comment likes, story likes, comments, follows and unfollows",
									})}
									value={form.actionDelayMinSec}
									min={1}
									max={600}
									onChange={(value) => patch({ actionDelayMinSec: value })}
								/>
								<NumberField
									label={t({
										fa: "حداکثر تأخیر (ثانیه)",
										en: "Max delay (sec)",
									})}
									hint={t({
										fa: "مکث هر عملیات به‌صورت تصادفی بین حداقل و حداکثر انتخاب می‌شود.",
										en: "Each action pauses for a random time between min and max.",
									})}
									value={form.actionDelayMaxSec}
									min={1}
									max={600}
									onChange={(value) => patch({ actionDelayMaxSec: value })}
								/>
							</Grid>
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
							<Box>
								<Typography
									variant="caption"
									sx={{
										display: "block",
										mb: 1,
										fontWeight: 650,
										color: "text.secondary",
									}}
								>
									{t({ fa: "روزهای فعال", en: "Active days" })}
								</Typography>
								<Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
									{weekdayLabels.map((day, index) => (
										<Checkbox
											key={day}
											label={day}
											checked={form.daysOfWeek.includes(index)}
											onChange={(event) => {
												const next = event.target.checked
													? [...form.daysOfWeek, index]
													: form.daysOfWeek.filter((value) => value !== index);
												patch({
													daysOfWeek: Array.from(new Set(next)).sort(),
												});
											}}
										/>
									))}
								</Stack>
							</Box>
							<Typography variant="caption" color="text.secondary">
								{t(
									{ fa: "آخرین ذخیره {date}", en: "Last saved {date}" },
									{ date: formatDateTime(settings.updatedAt, lang, timeZone) },
								)}
							</Typography>
						</Stack>
					</CardBody>
				</Card>

				<Box sx={{ display: "flex", justifyContent: "flex-end" }}>
					<Button type="submit" loading={pending}>
						{t({ fa: "ذخیره تنظیمات", en: "Save settings" })}
					</Button>
				</Box>
			</PageStack>
		</form>
	);
}
