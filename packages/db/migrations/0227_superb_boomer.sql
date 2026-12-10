SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "unchanged_commit_checked_at" timestamp with time zone;