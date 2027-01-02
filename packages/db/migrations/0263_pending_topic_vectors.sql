SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "pending_topic_vectors" (
	"topic_id" text PRIMARY KEY NOT NULL,
	"revision" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pending_topic_vectors" ADD CONSTRAINT "pending_topic_vectors_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;