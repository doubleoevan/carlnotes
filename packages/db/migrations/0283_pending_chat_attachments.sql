SET LOCAL lock_timeout = '3s';--> statement-breakpoint
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_attachments_pending_kept_idx" ON "chat_attachments" USING btree ("created_at") WHERE "status" = 'pending' AND "is_kept";
