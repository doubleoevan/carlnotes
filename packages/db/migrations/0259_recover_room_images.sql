SET LOCAL lock_timeout = '3s';--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE "room_attachments" ADD COLUMN "restarted_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "room_attachments_pending_images_idx" ON "room_attachments" USING btree ("created_at") WHERE "room_attachments"."status" = 'pending' and "room_attachments"."kind" = 'image';
