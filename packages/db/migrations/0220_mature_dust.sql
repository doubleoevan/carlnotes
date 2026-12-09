SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "room_mentions_unseen_user_message_idx" ON "room_mentions" USING btree ("user_id","message_id") WHERE "room_mentions"."seen_at" IS NULL;
