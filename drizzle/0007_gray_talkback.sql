ALTER TABLE "growth_settings" ALTER COLUMN "enabled" SET DEFAULT true;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "use_built_in_hashtags" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "posts_per_hashtag" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "candidates_per_hashtag" SET DEFAULT 10;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "unfollow_after_days" SET DEFAULT 7;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "reply_percentage" SET DEFAULT 50;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "like_comments_accounts" SET DEFAULT 6;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "like_comments_posts" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "story_accounts" SET DEFAULT 10;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "recent_post_accounts" SET DEFAULT 10;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "recent_posts_per_account" SET DEFAULT 3;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_likes_hourly" SET DEFAULT 30;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_comments_hourly" SET DEFAULT 8;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_follows_hourly" SET DEFAULT 12;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_unfollows_hourly" SET DEFAULT 12;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_run_minutes" SET DEFAULT 60;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "min_hours_between_runs" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "runs_per_day" SET DEFAULT 6;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "likes_per_day" SET DEFAULT 150;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "follows_per_day" SET DEFAULT 60;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "comments_per_day" SET DEFAULT 24;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "stories_per_day" SET DEFAULT 100;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "follow_percentage" SET DEFAULT 100;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "comment_percentage" SET DEFAULT 75;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "min_followers" SET DEFAULT 50;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_following" SET DEFAULT 5000;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_post_age_days" SET DEFAULT 14;--> statement-breakpoint
ALTER TABLE "service_settings" ALTER COLUMN "default_likes_per_day" SET DEFAULT 150;--> statement-breakpoint
ALTER TABLE "service_settings" ALTER COLUMN "default_follows_per_day" SET DEFAULT 60;--> statement-breakpoint
ALTER TABLE "service_settings" ALTER COLUMN "default_comments_per_day" SET DEFAULT 24;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_follow_followers_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_followers_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_followers_per_account" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_follow_back_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_back_amount" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_engage_users_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "engage_users_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "engage_users_posts" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_follow_by_tags_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_by_tags_candidates" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_direct_comments_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "direct_comment_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "direct_comment_posts_per_run" integer DEFAULT 4 NOT NULL;--> statement-breakpoint
-- Enable automation for existing accounts.
UPDATE "growth_settings" SET "enabled" = true;--> statement-breakpoint
-- Raise the previous conservative defaults. Rows whose owner already changed
-- any of the key limits are left untouched.
UPDATE "growth_settings" SET
  "use_built_in_hashtags" = false,
  "posts_per_hashtag" = 2,
  "candidates_per_hashtag" = 10,
  "unfollow_after_days" = 7,
  "reply_percentage" = 50,
  "like_comments_accounts" = 6,
  "like_comments_posts" = 2,
  "story_accounts" = 10,
  "recent_post_accounts" = 10,
  "recent_posts_per_account" = 3,
  "max_likes_hourly" = 30,
  "max_comments_hourly" = 8,
  "max_follows_hourly" = 12,
  "max_unfollows_hourly" = 12,
  "max_run_minutes" = 60,
  "min_hours_between_runs" = 2,
  "runs_per_day" = 6,
  "likes_per_day" = 150,
  "follows_per_day" = 60,
  "comments_per_day" = 24,
  "stories_per_day" = 100,
  "follow_percentage" = 100,
  "comment_percentage" = 75,
  "min_followers" = COALESCE("min_followers", 50),
  "max_following" = COALESCE("max_following", 5000),
  "max_post_age_days" = COALESCE("max_post_age_days", 14),
  "updated_at" = now()
WHERE "runs_per_day" = 4
  AND "likes_per_day" = 100
  AND "follows_per_day" = 40
  AND "comments_per_day" = 15
  AND "max_likes_hourly" = 25
  AND "max_follows_hourly" = 10
  AND "max_comments_hourly" = 5
  AND "follow_percentage" = 80
  AND "comment_percentage" = 50
  AND "posts_per_hashtag" = 1
  AND "candidates_per_hashtag" = 5;
