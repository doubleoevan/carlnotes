SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "read_estimate_cents" integer;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "changed_bytes" bigint;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "selection_bytes" bigint;