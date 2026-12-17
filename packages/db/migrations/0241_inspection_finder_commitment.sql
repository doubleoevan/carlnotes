SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "finder_committed_cents" numeric;
