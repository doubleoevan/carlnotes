SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TYPE "public"."plan" ADD VALUE 'enterpriseGrowth';--> statement-breakpoint
ALTER TYPE "public"."plan" ADD VALUE 'enterpriseScale';--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "inspection_payer" text DEFAULT 'platform' NOT NULL;