SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "platform_model" text;--> statement-breakpoint
ALTER TABLE "topic_repositories" ALTER COLUMN "inspection_model" SET DEFAULT 'anthropicStandard';
