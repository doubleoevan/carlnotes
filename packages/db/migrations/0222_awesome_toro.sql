SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "quality_evidence" jsonb;