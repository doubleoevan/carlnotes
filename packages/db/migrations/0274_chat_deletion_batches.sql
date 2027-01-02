SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "pending_object_deletions" ADD COLUMN IF NOT EXISTS "deletion_batch_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pending_deletion_batch_idx" ON "pending_object_deletions" USING btree ("deletion_batch_id","object_key") WHERE "pending_object_deletions"."deletion_batch_id" is not null;