import {
	boolean,
	date,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

/**
 * JSON types that are compatible with TanStack Start's server-function
 * serializability check (which rejects bare `unknown`/`Record<string, unknown>`).
 */
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

/* ------------------------------------------------------------------ */
/* Enums                                                               */
/* ------------------------------------------------------------------ */

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);
export const userStatusEnum = pgEnum("user_status", ["active", "suspended"]);
export const accountStatusEnum = pgEnum("account_status", [
	"pending",
	"active",
	"paused",
	"error",
	"verification_required",
]);
export const targetKindEnum = pgEnum("target_kind", [
	"hashtag",
	"username",
	"location",
]);
export const growthModeEnum = pgEnum("growth_mode", [
	"hashtag_engagement",
	"classic",
]);
export const jobTypeEnum = pgEnum("job_type", [
	"growth_run",
	"account_sync",
	"login_check",
]);
export const jobStatusEnum = pgEnum("job_status", [
	"queued",
	"running",
	"awaiting_code",
	"security_check",
	"succeeded",
	"failed",
	"canceled",
]);
export const activityActionEnum = pgEnum("activity_action", [
	"like",
	"follow",
	"unfollow",
	"comment",
	"story",
	"dm",
	"login",
	"info",
	"warning",
	"error",
]);
export const workerStatusEnum = pgEnum("worker_status", [
	"online",
	"idle",
	"busy",
	"offline",
]);

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

/**
 * A Growly user account. Authentication is handled locally (see
 * `src/lib/session.server.ts`), so this table owns the password hash.
 */
export const profiles = pgTable(
	"profiles",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		email: text("email").notNull(),
		displayName: text("display_name"),
		/** scrypt hash produced by `hashPassword()` in `password.server.ts`. */
		passwordHash: text("password_hash"),
		role: userRoleEnum("role").notNull().default("user"),
		status: userStatusEnum("status").notNull().default("active"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
	},
	(table) => [uniqueIndex("profiles_email_key").on(table.email)],
);

/**
 * Server-side login sessions. The raw token lives only in the `growly_session`
 * cookie; we persist its SHA-256 hash so a database leak cannot be replayed.
 */
export const sessions = pgTable(
	"sessions",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: uuid("user_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		tokenHash: text("token_hash").notNull(),
		userAgent: text("user_agent"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	},
	(table) => [
		uniqueIndex("sessions_token_hash_key").on(table.tokenHash),
		index("sessions_user_idx").on(table.userId),
	],
);

export const instagramAccounts = pgTable(
	"instagram_accounts",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: uuid("user_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		username: text("username").notNull(),
		/** AES-256-GCM encrypted password payload. Never logged or returned. */
		credentials: text("credentials").notNull(),
		proxyUrl: text("proxy_url"),
		status: accountStatusEnum("status").notNull().default("pending"),
		followers: integer("followers").notNull().default(0),
		following: integer("following").notNull().default(0),
		posts: integer("posts").notNull().default(0),
		/** Public profile details shown on the dashboard. */
		fullName: text("full_name"),
		bio: text("bio"),
		profilePicUrl: text("profile_pic_url"),
		profileSyncedAt: timestamp("profile_synced_at", { withTimezone: true }),
		lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
		lastRunAt: timestamp("last_run_at", { withTimezone: true }),
		lastError: text("last_error"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		uniqueIndex("instagram_accounts_user_username_key").on(
			table.userId,
			table.username,
		),
		index("instagram_accounts_user_idx").on(table.userId),
	],
);

export const growthSettings = pgTable(
	"growth_settings",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		accountId: uuid("account_id")
			.notNull()
			.references(() => instagramAccounts.id, { onDelete: "cascade" })
			.unique(),
		enabled: boolean("enabled").notNull().default(true),

		/**
		 * Which automation engine runs the job. `hashtag_engagement` mirrors
		 * `instapy-00/hashtag_engagement.py`; `classic` keeps the original
		 * InstaPy phase list. The hashtag engagement mode is the default.
		 */
		mode: growthModeEnum("mode").notNull().default("hashtag_engagement"),

		// Which activities are allowed (classic mode)
		likeByTags: boolean("like_by_tags").notNull().default(true),
		followByTags: boolean("follow_by_tags").notNull().default(false),
		interactByUsers: boolean("interact_by_users").notNull().default(false),
		unfollowEnabled: boolean("unfollow_enabled").notNull().default(false),
		watchStories: boolean("watch_stories").notNull().default(false),

		// Which independent tasks run in hashtag engagement mode
		hashtagTaskEnabled: boolean("hashtag_task_enabled").notNull().default(true),
		hashtagUnfollowTaskEnabled: boolean("hashtag_unfollow_task_enabled")
			.notNull()
			.default(true),
		hashtagCommentsTaskEnabled: boolean("hashtag_comments_task_enabled")
			.notNull()
			.default(true),
		hashtagStoriesTaskEnabled: boolean("hashtag_stories_task_enabled")
			.notNull()
			.default(true),
		/** Like the stories that the stories task watches. */
		likeStories: boolean("like_stories").notNull().default(true),
		/** Like alternating recent posts of followed accounts. */
		hashtagRecentPostsTaskEnabled: boolean("hashtag_recent_posts_task_enabled")
			.notNull()
			.default(true),
		/** Include the script's built-in Persian hashtag list. */
		useBuiltInHashtags: boolean("use_built_in_hashtags")
			.notNull()
			.default(false),
		/** Follow the followers of the target accounts. */
		hashtagFollowFollowersTaskEnabled: boolean(
			"hashtag_follow_followers_task_enabled",
		)
			.notNull()
			.default(true),
		followFollowersAccounts: integer("follow_followers_accounts")
			.notNull()
			.default(3),
		followFollowersPerAccount: integer("follow_followers_per_account")
			.notNull()
			.default(5),
		/** Follow people who commented on the target accounts' recent posts. */
		hashtagFollowCommentersTaskEnabled: boolean(
			"hashtag_follow_commenters_task_enabled",
		)
			.notNull()
			.default(true),
		followCommentersAccounts: integer("follow_commenters_accounts")
			.notNull()
			.default(3),
		followCommentersPerAccount: integer("follow_commenters_per_account")
			.notNull()
			.default(3),
		followCommentersPosts: integer("follow_commenters_posts")
			.notNull()
			.default(3),
		followCommentersDays: integer("follow_commenters_days")
			.notNull()
			.default(365),
		/**
		 * Send a direct message to people who commented on the target
		 * accounts' recent posts. The message references a randomly selected
		 * post from the same target page.
		 */
		hashtagDmCommentersTaskEnabled: boolean(
			"hashtag_dm_commenters_task_enabled",
		)
			.notNull()
			.default(false),
		dmCommentersAccounts: integer("dm_commenters_accounts")
			.notNull()
			.default(3),
		dmCommentersPerRun: integer("dm_commenters_per_run").notNull().default(4),
		dmCommentersPosts: integer("dm_commenters_posts").notNull().default(3),
		dmCommentersDays: integer("dm_commenters_days").notNull().default(365),
		dmMessageTemplate: text("dm_message_template")
			.notNull()
			.default(
				"سلام 👋 این پست @{account} رو دیدم، شاید برات جالب باشه:\n{post_url}",
			),
		dmsPerDay: integer("dms_per_day").notNull().default(20),
		/** Follow back people who recently followed this account. */
		hashtagFollowBackTaskEnabled: boolean("hashtag_follow_back_task_enabled")
			.notNull()
			.default(true),
		followBackAmount: integer("follow_back_amount").notNull().default(10),
		/** Like/comment/follow the target accounts' recent posts. */
		hashtagEngageUsersTaskEnabled: boolean("hashtag_engage_users_task_enabled")
			.notNull()
			.default(true),
		engageUsersAccounts: integer("engage_users_accounts").notNull().default(3),
		engageUsersPosts: integer("engage_users_posts").notNull().default(2),
		/** Follow posters from hashtags independently of the like loop. */
		hashtagFollowByTagsTaskEnabled: boolean(
			"hashtag_follow_by_tags_task_enabled",
		)
			.notNull()
			.default(true),
		followByTagsCandidates: integer("follow_by_tags_candidates")
			.notNull()
			.default(10),
		/** Post comments on target/followed accounts' recent posts. */
		hashtagDirectCommentsTaskEnabled: boolean(
			"hashtag_direct_comments_task_enabled",
		)
			.notNull()
			.default(true),
		directCommentAccounts: integer("direct_comment_accounts")
			.notNull()
			.default(3),
		directCommentPostsPerRun: integer("direct_comment_posts_per_run")
			.notNull()
			.default(4),
		/**
		 * Reply to recent posts of people who follow this account. Unlike the
		 * direct-comment task (which targets configured/followed accounts),
		 * this engages the audience that already opted in by following.
		 */
		hashtagReplyFollowersTaskEnabled: boolean(
			"hashtag_reply_followers_task_enabled",
		)
			.notNull()
			.default(true),
		replyFollowersAccounts: integer("reply_followers_accounts")
			.notNull()
			.default(3),
		replyFollowersPostsPerAccount: integer("reply_followers_posts_per_account")
			.notNull()
			.default(1),
		replyFollowersPerRun: integer("reply_followers_per_run")
			.notNull()
			.default(3),
		/** One reply template per line; `{username}` becomes the follower. */
		followerReplyTemplate: text("follower_reply_template")
			.notNull()
			.default(
				"@{username} چه پست قشنگی ❤️\n@{username} عالی بود 👌\n@{username} دمت گرم 🙌",
			),

		/**
		 * Hashtag engagement pacing. These mirror the script's command-line
		 * options and are ignored by classic mode.
		 */
		postsPerHashtag: integer("posts_per_hashtag").notNull().default(2),
		candidatesPerHashtag: integer("candidates_per_hashtag")
			.notNull()
			.default(10),
		includeTopPosts: boolean("include_top_posts").notNull().default(false),
		unfollowAfterDays: integer("unfollow_after_days").notNull().default(3),
		/** Also unfollow accounts that have stopped posting. */
		inactiveUnfollowEnabled: boolean("inactive_unfollow_enabled")
			.notNull()
			.default(false),
		/** An account is inactive when its newest post is older than this. */
		inactiveDays: integer("inactive_days").notNull().default(90),
		/** How many followed accounts to inspect for inactivity per run. */
		inactiveScanLimit: integer("inactive_scan_limit").notNull().default(40),
		replyPercentage: integer("reply_percentage").notNull().default(50),
		likeCommentsAccounts: integer("like_comments_accounts")
			.notNull()
			.default(6),
		likeCommentsPosts: integer("like_comments_posts").notNull().default(2),
		likeCommentsPerPost: integer("like_comments_per_post").notNull().default(2),
		storyAccounts: integer("story_accounts").notNull().default(10),
		recentPostAccounts: integer("recent_post_accounts").notNull().default(10),
		recentPostsPerAccount: integer("recent_posts_per_account")
			.notNull()
			.default(3),
		maxLikesHourly: integer("max_likes_hourly").notNull().default(30),
		maxCommentsHourly: integer("max_comments_hourly").notNull().default(8),
		maxFollowsHourly: integer("max_follows_hourly").notNull().default(12),
		maxUnfollowsHourly: integer("max_unfollows_hourly").notNull().default(12),
		maxRunMinutes: integer("max_run_minutes").notNull().default(60),
		minHoursBetweenRuns: integer("min_hours_between_runs").notNull().default(2),
		chunkSize: integer("chunk_size").notNull().default(4),
		chunkPauseMin: integer("chunk_pause_min").notNull().default(2),
		chunkPauseMax: integer("chunk_pause_max").notNull().default(4),

		// Daily budget
		runsPerDay: integer("runs_per_day").notNull().default(6),
		likesPerDay: integer("likes_per_day").notNull().default(150),
		followsPerDay: integer("follows_per_day").notNull().default(60),
		unfollowsPerDay: integer("unfollows_per_day").notNull().default(40),
		commentsPerDay: integer("comments_per_day").notNull().default(24),
		storiesPerDay: integer("stories_per_day").notNull().default(100),

		// Per-run behaviour
		interactionsPerRun: integer("interactions_per_run").notNull().default(30),
		followPercentage: integer("follow_percentage").notNull().default(100),
		commentPercentage: integer("comment_percentage").notNull().default(75),
		comments: jsonb("comments").$type<string[]>().notNull().default([]),
		/** Replies used by hashtag engagement's comment-like task. */
		replies: jsonb("replies").$type<string[]>().notNull().default([]),

		// Filters
		blacklistTags: jsonb("blacklist_tags")
			.$type<string[]>()
			.notNull()
			.default([]),
		ignoreUsers: jsonb("ignore_users").$type<string[]>().notNull().default([]),
		dontIncludeUsers: jsonb("dont_include_users")
			.$type<string[]>()
			.notNull()
			.default([]),
		interactUsers: jsonb("interact_users")
			.$type<string[]>()
			.notNull()
			.default([]),
		minFollowers: integer("min_followers").default(50),
		maxFollowers: integer("max_followers"),
		minFollowing: integer("min_following"),
		maxFollowing: integer("max_following").default(5000),
		/**
		 * Only follow accounts whose follower/following counts differ by at
		 * most this many. Null disables the filter. Applies to follows only,
		 * never to likes, comments or stories.
		 */
		maxFollowDifference: integer("max_follow_difference").default(5000),
		maxPostAgeDays: integer("max_post_age_days").default(14),
		skipPrivateAccounts: boolean("skip_private_accounts")
			.notNull()
			.default(true),

		// Pacing & schedule
		actionDelayMinSec: integer("action_delay_min_sec").notNull().default(25),
		actionDelayMaxSec: integer("action_delay_max_sec").notNull().default(60),
		workingHoursStart: integer("working_hours_start").notNull().default(8),
		workingHoursEnd: integer("working_hours_end").notNull().default(23),
		daysOfWeek: jsonb("days_of_week")
			.$type<number[]>()
			.notNull()
			.default([0, 1, 2, 3, 4, 5, 6]),
		timezone: text("timezone").notNull().default("UTC"),

		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [index("growth_settings_account_idx").on(table.accountId)],
);

export const targets = pgTable(
	"targets",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		accountId: uuid("account_id")
			.notNull()
			.references(() => instagramAccounts.id, { onDelete: "cascade" }),
		kind: targetKindEnum("kind").notNull(),
		value: text("value").notNull(),
		enabled: boolean("enabled").notNull().default(true),
		weight: integer("weight").notNull().default(1),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		uniqueIndex("targets_account_kind_value_key").on(
			table.accountId,
			table.kind,
			table.value,
		),
		index("targets_account_idx").on(table.accountId),
	],
);

export const jobs = pgTable(
	"jobs",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: uuid("user_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		accountId: uuid("account_id")
			.notNull()
			.references(() => instagramAccounts.id, { onDelete: "cascade" }),
		type: jobTypeEnum("type").notNull().default("growth_run"),
		status: jobStatusEnum("status").notNull().default("queued"),
		priority: integer("priority").notNull().default(0),
		/** Frozen snapshot of settings + targets at enqueue time. */
		payload: jsonb("payload").$type<JsonObject>().notNull().default({}),
		attempts: integer("attempts").notNull().default(0),
		maxAttempts: integer("max_attempts").notNull().default(2),
		progress: integer("progress").notNull().default(0),
		scheduledFor: timestamp("scheduled_for", { withTimezone: true })
			.notNull()
			.defaultNow(),
		lockedAt: timestamp("locked_at", { withTimezone: true }),
		lockedBy: text("locked_by"),
		startedAt: timestamp("started_at", { withTimezone: true }),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		result: jsonb("result").$type<JsonObject>(),
		error: text("error"),
		/** Code the user typed in the UI for Instagram's email/2FA challenge. */
		verificationCode: text("verification_code"),
		verificationRequestedAt: timestamp("verification_requested_at", {
			withTimezone: true,
		}),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("jobs_status_scheduled_idx").on(table.status, table.scheduledFor),
		index("jobs_account_idx").on(table.accountId),
		index("jobs_user_idx").on(table.userId),
	],
);

/**
 * A screenshot and description of an Instagram security check that the worker
 * cannot solve. Kept out of `jobs` so the frequently-polled job lists do not
 * carry a large image on every refresh; the account page fetches it once when
 * the security-check card is shown.
 */
export const jobChallenges = pgTable("job_challenges", {
	jobId: uuid("job_id")
		.primaryKey()
		.references(() => jobs.id, { onDelete: "cascade" }),
	reason: text("reason").notNull().default("challenge"),
	message: text("message"),
	pageUrl: text("page_url"),
	screenshot: text("screenshot"),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const activityLogs = pgTable(
	"activity_logs",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: uuid("user_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		accountId: uuid("account_id")
			.notNull()
			.references(() => instagramAccounts.id, { onDelete: "cascade" }),
		jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
		action: activityActionEnum("action").notNull(),
		target: text("target"),
		message: text("message"),
		detail: jsonb("detail").$type<JsonObject>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("activity_logs_account_created_idx").on(
			table.accountId,
			table.createdAt,
		),
		index("activity_logs_user_created_idx").on(table.userId, table.createdAt),
	],
);

export const accountStatsDaily = pgTable(
	"account_stats_daily",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		userId: uuid("user_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		accountId: uuid("account_id")
			.notNull()
			.references(() => instagramAccounts.id, { onDelete: "cascade" }),
		day: date("day").notNull(),
		likes: integer("likes").notNull().default(0),
		follows: integer("follows").notNull().default(0),
		unfollows: integer("unfollows").notNull().default(0),
		comments: integer("comments").notNull().default(0),
		stories: integer("stories").notNull().default(0),
		dms: integer("dms").notNull().default(0),
		errors: integer("errors").notNull().default(0),
		followers: integer("followers"),
		following: integer("following"),
		posts: integer("posts"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		uniqueIndex("account_stats_daily_account_day_key").on(
			table.accountId,
			table.day,
		),
		index("account_stats_daily_user_idx").on(table.userId),
	],
);

/** Singleton row (id = 'global') with platform-wide switches. */
export const serviceSettings = pgTable("service_settings", {
	id: text("id").primaryKey().default("global"),
	workerEnabled: boolean("worker_enabled").notNull().default(true),
	maintenanceMode: boolean("maintenance_mode").notNull().default(false),
	registrationOpen: boolean("registration_open").notNull().default(true),
	maxAccountsPerUser: integer("max_accounts_per_user").notNull().default(3),
	defaultLikesPerDay: integer("default_likes_per_day").notNull().default(150),
	defaultFollowsPerDay: integer("default_follows_per_day")
		.notNull()
		.default(60),
	defaultUnfollowsPerDay: integer("default_unfollows_per_day")
		.notNull()
		.default(40),
	defaultCommentsPerDay: integer("default_comments_per_day")
		.notNull()
		.default(24),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/** Heartbeats from the Python automation workers. */
export const workers = pgTable(
	"workers",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		name: text("name").notNull(),
		status: workerStatusEnum("status").notNull().default("online"),
		version: text("version"),
		concurrency: integer("concurrency").notNull().default(1),
		currentJobId: uuid("current_job_id"),
		lastHeartbeatAt: timestamp("last_heartbeat_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		startedAt: timestamp("started_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [uniqueIndex("workers_name_key").on(table.name)],
);

/* ------------------------------------------------------------------ */
/* Inferred types                                                      */
/* ------------------------------------------------------------------ */

export type Profile = typeof profiles.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type InstagramAccount = typeof instagramAccounts.$inferSelect;
export type GrowthSettings = typeof growthSettings.$inferSelect;
export type Target = typeof targets.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type ActivityLog = typeof activityLogs.$inferSelect;
export type AccountStatsDaily = typeof accountStatsDaily.$inferSelect;
export type ServiceSettings = typeof serviceSettings.$inferSelect;
export type Worker = typeof workers.$inferSelect;
