CREATE TYPE "public"."growth_mode" AS ENUM('hashtag_engagement', 'classic');--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "follow_percentage" SET DEFAULT 80;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "comment_percentage" SET DEFAULT 50;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_follow_difference" SET DEFAULT 5000;--> statement-breakpoint
ALTER TABLE "growth_settings" ALTER COLUMN "max_post_age_days" SET DEFAULT 7;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "mode" "growth_mode" DEFAULT 'hashtag_engagement' NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_unfollow_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_comments_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_stories_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "use_built_in_hashtags" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "posts_per_hashtag" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "candidates_per_hashtag" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "include_top_posts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "unfollow_after_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "reply_percentage" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "like_comments_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "like_comments_posts" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "like_comments_per_post" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "story_accounts" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "max_likes_hourly" integer DEFAULT 25 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "max_comments_hourly" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "max_follows_hourly" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "max_unfollows_hourly" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "max_run_minutes" integer DEFAULT 45 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "min_hours_between_runs" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "chunk_size" integer DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "chunk_pause_min" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "chunk_pause_max" integer DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "replies" jsonb DEFAULT '[]'::jsonb NOT NULL;