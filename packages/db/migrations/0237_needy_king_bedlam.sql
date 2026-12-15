SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "stage_durations_ms" jsonb;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "source_read_metrics" jsonb;