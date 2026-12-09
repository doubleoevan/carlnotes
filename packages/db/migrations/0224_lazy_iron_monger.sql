SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- The previous release no longer reads is_free_public. Only this unreleased change introduced it on topic_repositories, inspections and spends.
ALTER TABLE "topic_repositories" RENAME COLUMN "is_free_public" TO "uses_free_public_inspection_allowance";--> statement-breakpoint
ALTER TABLE "inspections" RENAME COLUMN "is_free_public" TO "uses_free_public_inspection_allowance";--> statement-breakpoint
ALTER TABLE "spends" RENAME COLUMN "is_free_public" TO "uses_free_public_inspection_allowance";--> statement-breakpoint
ALTER TABLE "topic_repositories" DROP CONSTRAINT "free_public_repository";--> statement-breakpoint
DROP INDEX "free_public_inspection_owner_kind";--> statement-breakpoint
CREATE UNIQUE INDEX "free_public_inspection_owner_kind" ON "topic_repositories" USING btree ("owner_id","inspection_kind") WHERE "topic_repositories"."uses_free_public_inspection_allowance";--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "free_public_repository" CHECK (not "topic_repositories"."uses_free_public_inspection_allowance" or ("topic_repositories"."github_grant_id" is null and "topic_repositories"."repository_visibility" = 'public'));
