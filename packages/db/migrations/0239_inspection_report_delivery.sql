SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspections_pending_report_idx" ON "inspections" USING btree ("updated_at","id") WHERE "status" = 'succeeded' AND "topic_id" IS NOT NULL AND ("email_state" IN ('waiting','report','episode') OR "stage" IN ('recording','rendering'));
