ALTER TYPE "public"."job_status" ADD VALUE 'awaiting_code' BEFORE 'succeeded';--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "verification_code" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "verification_requested_at" timestamp with time zone;