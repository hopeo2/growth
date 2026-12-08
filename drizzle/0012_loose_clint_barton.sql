ALTER TABLE "growth_settings" ALTER COLUMN "unfollow_after_days" SET DEFAULT 3;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "inactive_unfollow_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "inactive_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "growth_settings" ADD COLUMN "inactive_scan_limit" integer DEFAULT 40 NOT NULL;--> statement-breakpoint
UPDATE "growth_settings" SET "unfollow_after_days" = 3 WHERE "unfollow_after_days" = 7;
