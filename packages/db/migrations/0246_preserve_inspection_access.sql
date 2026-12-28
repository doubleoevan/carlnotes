SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_repositories"
	ADD COLUMN "access_change" text,
	ADD COLUMN "visibility_before_pause" "visibility",
	ADD COLUMN "schedule_resumed_at" timestamp with time zone;
