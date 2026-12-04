CREATE TABLE "job_challenges" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"reason" text DEFAULT 'challenge' NOT NULL,
	"message" text,
	"page_url" text,
	"screenshot" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_challenges" ADD CONSTRAINT "job_challenges_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;