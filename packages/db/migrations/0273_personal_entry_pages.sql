SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "topic_personal_source_contexts" ADD COLUMN IF NOT EXISTS "entries_revision" text;
--> statement-breakpoint
CREATE FUNCTION change_personal_entry_pages() RETURNS trigger LANGUAGE plpgsql AS $pages$
BEGIN
  -- Leave summary progress alone when ciphertext changes length during rotation.
  IF TG_OP='UPDATE' THEN
    UPDATE topic_personal_source_contexts SET entries_revision=gen_random_uuid()::text
    WHERE (topic_id,user_id) IN ((OLD.topic_id,OLD.user_id),(NEW.topic_id,NEW.user_id));
  ELSE
    UPDATE topic_personal_source_contexts c SET entries_revision=gen_random_uuid()::text
    FROM (SELECT DISTINCT topic_id,user_id FROM changed_entries) e
    WHERE c.topic_id=e.topic_id AND c.user_id=e.user_id;
  END IF;
  RETURN NULL;
END $pages$;
--> statement-breakpoint
CREATE TRIGGER inserted_personal_entry_pages AFTER INSERT ON personal_source_entries
REFERENCING NEW TABLE AS changed_entries FOR EACH STATEMENT EXECUTE FUNCTION change_personal_entry_pages();
--> statement-breakpoint
CREATE TRIGGER removed_personal_entry_pages AFTER DELETE ON personal_source_entries
REFERENCING OLD TABLE AS changed_entries FOR EACH STATEMENT EXECUTE FUNCTION change_personal_entry_pages();
--> statement-breakpoint
CREATE TRIGGER updated_personal_entry_pages AFTER UPDATE OF id,source_id,topic_id,user_id,received_at,encrypted_payload ON personal_source_entries
FOR EACH ROW EXECUTE FUNCTION change_personal_entry_pages();
