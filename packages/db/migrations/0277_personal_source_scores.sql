SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "personal_source_scores" (
	"topic_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"user_id" text NOT NULL,
	"revision" integer NOT NULL,
	"input_hash" text NOT NULL,
	"encrypted_score" text NOT NULL,
	CONSTRAINT "personal_source_scores_topic_id_resource_id_user_id_pk" PRIMARY KEY("topic_id","resource_id","user_id"),
	CONSTRAINT "personal_source_scores_ciphertext" CHECK (("personal_source_scores"."encrypted_score" like 'enc1:%' or "personal_source_scores"."encrypted_score" like 'enc2:%'))
);
--> statement-breakpoint
ALTER TABLE "personal_source_scores" ADD CONSTRAINT "personal_source_scores_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_source_scores" ADD CONSTRAINT "personal_source_scores_topic_id_user_id_topic_personal_source_contexts_topic_id_user_id_fk" FOREIGN KEY ("topic_id","user_id") REFERENCES "public"."topic_personal_source_contexts"("topic_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "personal_source_scores_sender" ON "personal_source_scores" USING btree ("topic_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "personal_source_scores_resource" ON "personal_source_scores" USING btree ("resource_id");
--> statement-breakpoint
CREATE FUNCTION discard_personal_source_scores() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM personal_source_scores WHERE topic_id = OLD.topic_id AND user_id = OLD.user_id;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER discard_personal_source_scores AFTER UPDATE OF revision, state ON topic_personal_source_contexts
FOR EACH ROW WHEN (OLD.revision IS DISTINCT FROM NEW.revision OR NEW.state <> 'ready')
EXECUTE FUNCTION discard_personal_source_scores();
