ALTER TABLE "instagram_accounts" ADD COLUMN "full_name" text;--> statement-breakpoint
ALTER TABLE "instagram_accounts" ADD COLUMN "bio" text;--> statement-breakpoint
ALTER TABLE "instagram_accounts" ADD COLUMN "profile_pic_url" text;--> statement-breakpoint
ALTER TABLE "instagram_accounts" ADD COLUMN "profile_synced_at" timestamp with time zone;