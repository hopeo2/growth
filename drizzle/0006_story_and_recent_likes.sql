ALTER TABLE "growth_settings" ADD COLUMN "like_stories" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "hashtag_recent_posts_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "recent_post_accounts" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "recent_posts_per_account" integer DEFAULT 2 NOT NULL;