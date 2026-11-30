SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_videos" ADD COLUMN "cost_in_spend_rows" numeric(12, 6) DEFAULT '0' NOT NULL;