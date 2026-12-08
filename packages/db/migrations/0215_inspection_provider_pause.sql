SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "provider_pause" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "provider_paused_at" timestamp with time zone;