ALTER TYPE "public"."activity_action" ADD VALUE 'dm' BEFORE 'login';--> statement-breakpoint
ALTER TABLE "account_stats_daily" ADD COLUMN "dms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_dm_commenters_task_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "dm_commenters_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "dm_commenters_per_run" integer DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "dm_commenters_posts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "dm_commenters_days" integer DEFAULT 365 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "dm_message_template" text DEFAULT 'سلام 👋 این پست @{account} رو دیدم، شاید برات جالب باشه:
{post_url}' NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "dms_per_day" integer DEFAULT 20 NOT NULL;