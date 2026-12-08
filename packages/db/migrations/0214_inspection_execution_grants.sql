SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_connections" ADD COLUMN "credential_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_execution_models" ADD COLUMN "rates" jsonb;--> statement-breakpoint
ALTER TABLE "inspection_execution_models" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inspection_model_calls" ADD COLUMN "pending_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "customer_hold_cents" integer DEFAULT 0 NOT NULL;