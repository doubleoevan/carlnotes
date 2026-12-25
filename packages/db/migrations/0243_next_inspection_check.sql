SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN IF NOT EXISTS "next_inspection_check_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "topic_repositories_next_check_idx" ON "topic_repositories" USING btree ("next_inspection_check_at" NULLS FIRST,"topic_id") WHERE "topic_repositories"."paused_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_expires_at_idx" ON "sessions" USING btree ("expires_at");
