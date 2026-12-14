SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "subscriptions_topic_created_subscriber_idx" ON "subscriptions" USING btree ("topic_id","created_at" DESC NULLS LAST,"subscriber_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_admin_role_idx" ON "users" USING btree ("id") WHERE "users"."role" = 'admin';--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "screen_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "closing_at" timestamp with time zone;
