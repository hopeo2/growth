ALTER TABLE "growth_settings" ADD COLUMN "hashtag_follow_commenters_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_commenters_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_commenters_per_account" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_commenters_posts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follow_commenters_days" integer DEFAULT 365 NOT NULL;