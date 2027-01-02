SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN IF NOT EXISTS "is_manual_overage" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN IF NOT EXISTS "overage_attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN IF NOT EXISTS "overage_reported_at" timestamp with time zone;