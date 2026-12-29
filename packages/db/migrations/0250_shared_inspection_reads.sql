SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "inspection_file_note_sources" (
	"note_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"snapshot" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "inspection_file_note_sources_note_id_topic_id_snapshot_pk" PRIMARY KEY("note_id","topic_id","snapshot")
);
--> statement-breakpoint
CREATE TABLE "inspection_file_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"github_repository_id" bigint NOT NULL,
	"input_digest" text NOT NULL,
	"writer" text NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"deadline" timestamp with time zone NOT NULL,
	"payload" jsonb,
	CONSTRAINT "inspection_file_note_ciphertext" CHECK ((("inspection_file_notes"."payload" #>> '{}') like 'enc1:%' or ("inspection_file_notes"."payload" #>> '{}') like 'enc2:%'))
);
--> statement-breakpoint
ALTER TABLE "inspection_file_note_sources" ADD CONSTRAINT "inspection_file_note_sources_note_id_inspection_file_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."inspection_file_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_file_note_sources" ADD CONSTRAINT "inspection_file_note_sources_topic_id_topic_repositories_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic_repositories"("topic_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_file_notes" ADD CONSTRAINT "inspection_file_notes_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_file_source_topic" ON "inspection_file_note_sources" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "inspection_file_source_snapshot" ON "inspection_file_note_sources" USING btree ("snapshot");--> statement-breakpoint
CREATE INDEX "inspection_file_source_expiry" ON "inspection_file_note_sources" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_file_input" ON "inspection_file_notes" USING btree ("owner_id","github_repository_id","input_digest");