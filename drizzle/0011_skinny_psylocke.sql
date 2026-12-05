ALTER TABLE "growth_settings" ADD COLUMN "hashtag_reply_followers_task_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "reply_followers_accounts" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "reply_followers_posts_per_account" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "reply_followers_per_run" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "follower_reply_template" text DEFAULT '@{username} چه پست قشنگی ❤️
@{username} عالی بود 👌
@{username} دمت گرم 🙌' NOT NULL;