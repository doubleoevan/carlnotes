SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TYPE "public"."inspection_kind" ADD VALUE 'quality';--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "affected_modules" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "affected_sites" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "is_free_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "is_free_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "free_public_inspection_owner_kind" ON "topic_repositories" USING btree ("owner_id","inspection_kind") WHERE "topic_repositories"."is_free_public";--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "free_public_repository" CHECK (not "topic_repositories"."is_free_public" or ("topic_repositories"."github_grant_id" is null and "topic_repositories"."repository_visibility" = 'public'));