SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_author_post_idx" ON "comments" USING btree ("author_user_id","post_id") WHERE "comments"."post_id" is not null;
