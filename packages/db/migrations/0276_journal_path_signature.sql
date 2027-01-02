SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "repository_takeaways" ADD COLUMN IF NOT EXISTS "path_signature" text;