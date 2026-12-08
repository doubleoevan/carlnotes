SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "github_app_deliveries" ADD COLUMN "cleanup_topic_ids" text[];--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "first_push_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "latest_push_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "last_push_inspection_at" timestamp with time zone;