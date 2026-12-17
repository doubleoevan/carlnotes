SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "finding_budget_cents" integer;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "stop_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "finding_ended_at" timestamp with time zone;
