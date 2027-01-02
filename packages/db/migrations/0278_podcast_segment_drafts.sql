SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "podcast_segment_drafts" (
	"podcast_episode_id" text NOT NULL,
	"segment_index" integer NOT NULL,
	"input_hash" text NOT NULL,
	"draft" jsonb NOT NULL,
	CONSTRAINT "podcast_segment_drafts_podcast_episode_id_segment_index_pk" PRIMARY KEY("podcast_episode_id","segment_index"),
	CONSTRAINT "podcast_segment_drafts_ciphertext" CHECK ((("podcast_segment_drafts"."draft" #>> '{}') like 'enc1:%' or ("podcast_segment_drafts"."draft" #>> '{}') like 'enc2:%'))
);
--> statement-breakpoint
ALTER TABLE "podcast_segment_drafts" ADD CONSTRAINT "podcast_segment_drafts_podcast_episode_id_episodes_id_fk" FOREIGN KEY ("podcast_episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;