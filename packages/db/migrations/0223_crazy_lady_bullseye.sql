SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "spends" ADD COLUMN "is_free_public" boolean DEFAULT false NOT NULL;