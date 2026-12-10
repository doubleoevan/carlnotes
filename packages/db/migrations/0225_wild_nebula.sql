SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TYPE "public"."inspection_kind" ADD VALUE 'upgrades';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "upgrade_rows" jsonb;