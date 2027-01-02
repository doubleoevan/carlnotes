SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "parent_author_user_id" text;--> statement-breakpoint
ALTER TABLE "reactions" ADD COLUMN IF NOT EXISTS "comment_author_user_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "comments_parent_author_created_idx" ON "comments" USING btree ("parent_author_user_id","created_at") WHERE "comments"."parent_author_user_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reactions_comment_author_created_idx" ON "reactions" USING btree ("comment_author_user_id","created_at") WHERE "reactions"."comment_author_user_id" is not null;
--> statement-breakpoint
CREATE FUNCTION set_reply_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT author_user_id INTO NEW.parent_author_user_id FROM comments WHERE id = NEW.parent_comment_id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER reply_recipient BEFORE INSERT OR UPDATE OF parent_comment_id ON comments
FOR EACH ROW WHEN (NEW.parent_comment_id IS NOT NULL) EXECUTE FUNCTION set_reply_recipient();
--> statement-breakpoint
CREATE FUNCTION set_comment_reaction_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT author_user_id INTO NEW.comment_author_user_id FROM comments WHERE id = NEW.comment_id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER comment_reaction_recipient BEFORE INSERT OR UPDATE OF comment_id ON reactions
FOR EACH ROW WHEN (NEW.comment_id IS NOT NULL) EXECUTE FUNCTION set_comment_reaction_recipient();
--> statement-breakpoint
CREATE TABLE drizzle.pending_reply_recipients (id integer);
--> statement-breakpoint
CREATE TABLE drizzle.pending_comment_reaction_recipients (id integer);
