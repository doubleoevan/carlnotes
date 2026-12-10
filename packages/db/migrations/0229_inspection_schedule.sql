SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "scheduled_frequency" text;