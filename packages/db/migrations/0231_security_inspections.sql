SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TYPE "public"."inspection_kind" ADD VALUE 'security';--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_security_never_public" CHECK ("topics"."inspection_kind"::text is distinct from 'security' or "topics"."visibility" <> 'public');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "drizzle"."pending_security_recommendations" ("marker" boolean);
