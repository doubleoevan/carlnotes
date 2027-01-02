SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "billing_revision" integer DEFAULT 0 NOT NULL;
