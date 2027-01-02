SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "user_storage_totals" (
	"user_id" text PRIMARY KEY NOT NULL,
	"attributed_bytes" bigint DEFAULT 0 NOT NULL,
	"needs_refresh" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_storage_totals" ADD CONSTRAINT "user_storage_totals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "user_storage_refresh_idx" ON "user_storage_totals" USING btree ("needs_refresh","user_id");
--> statement-breakpoint
CREATE FUNCTION set_inline_resource_bytes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.content_bytes IS NULL AND NEW.content IS NOT NULL THEN
  NEW.content_bytes := octet_length(NEW.content);
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER inline_resource_bytes BEFORE INSERT OR UPDATE OF content,content_bytes ON resources
 FOR EACH ROW EXECUTE FUNCTION set_inline_resource_bytes();
--> statement-breakpoint
CREATE FUNCTION queue_user_storage_count() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected_users text[];
BEGIN
 IF TG_TABLE_NAME = 'topics' THEN
  affected_users := ARRAY[OLD.owner_id,NEW.owner_id];
 ELSIF TG_TABLE_NAME = 'chat_attachments' THEN
  affected_users := ARRAY[OLD.user_id,NEW.user_id];
 ELSIF TG_TABLE_NAME = 'resources' THEN
  IF NEW.content_bytes IS NOT DISTINCT FROM OLD.content_bytes AND
     (NEW.embedding IS NULL) = (OLD.embedding IS NULL) THEN RETURN NULL; END IF;
  SELECT array_agg(DISTINCT t.owner_id) INTO affected_users
  FROM findings f JOIN topics t ON t.id = f.topic_id WHERE f.resource_id = NEW.id;
 ELSE
  SELECT array_agg(DISTINCT owner_id) INTO affected_users FROM topics WHERE id IN (NEW.topic_id,OLD.topic_id);
 END IF;
 -- Ignore a cascading account deletion. Lock owners in order and coalesce outstanding work.
 INSERT INTO user_storage_totals(user_id)
 SELECT id FROM users WHERE id = ANY(affected_users) ORDER BY id
 ON CONFLICT(user_id) DO UPDATE SET needs_refresh = true WHERE NOT user_storage_totals.needs_refresh;
 RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER count_topic_storage AFTER UPDATE OF owner_id OR DELETE ON topics
 FOR EACH ROW EXECUTE FUNCTION queue_user_storage_count();
--> statement-breakpoint
CREATE TRIGGER count_finding_storage AFTER INSERT OR UPDATE OF topic_id,resource_id OR DELETE ON findings
 FOR EACH ROW EXECUTE FUNCTION queue_user_storage_count();
--> statement-breakpoint
CREATE TRIGGER count_resource_storage AFTER UPDATE OF content,content_bytes,embedding ON resources
 FOR EACH ROW EXECUTE FUNCTION queue_user_storage_count();
--> statement-breakpoint
CREATE TRIGGER count_attachment_storage AFTER INSERT OR UPDATE OF topic_id,byte_size OR DELETE ON attachments
 FOR EACH ROW EXECUTE FUNCTION queue_user_storage_count();
--> statement-breakpoint
CREATE TRIGGER count_chat_storage AFTER INSERT OR UPDATE OF user_id,byte_size OR DELETE ON chat_attachments
 FOR EACH ROW EXECUTE FUNCTION queue_user_storage_count();
--> statement-breakpoint
CREATE TABLE drizzle.pending_user_storage_totals (id integer);
