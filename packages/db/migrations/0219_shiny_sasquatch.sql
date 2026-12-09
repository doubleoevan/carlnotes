SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "room_messages" ADD COLUMN "mention_excerpt" text;
