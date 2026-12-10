SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- The previous release no longer reads unchanged_commit_checked_at. Only the unreleased Tech Stack change added it.
-- Keep the older repository and cost columns intact for rolling deploys. Never convert a scheduled run to paid work.
UPDATE "topic_repositories" SET "paused_at" = now(), "pause_reason" = 'unavailable'
WHERE "uses_free_public_inspection_allowance" AND "paused_at" IS NULL;--> statement-breakpoint
ALTER TABLE "topic_repositories" DROP COLUMN "unchanged_commit_checked_at";
