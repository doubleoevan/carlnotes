SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "github_repository_grants" ADD COLUMN "github_user_id" bigint;--> statement-breakpoint
ALTER TABLE "github_repository_grants" ADD COLUMN "generation" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "inspection_repository_grant_idx" ON "topic_repositories" USING btree ("github_grant_id");