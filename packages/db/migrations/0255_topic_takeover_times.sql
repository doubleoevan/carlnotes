SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "taken_over_at" timestamp with time zone;