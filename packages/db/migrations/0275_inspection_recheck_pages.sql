SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN IF NOT EXISTS "has_credited_tests" boolean;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_findings_topic_created_idx" ON "inspection_findings" USING btree ("topic_id","created_at","id");