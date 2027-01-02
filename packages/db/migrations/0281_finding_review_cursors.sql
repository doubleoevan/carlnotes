SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "finding_review_cursors" (
	"topic_id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "finding_review_cursors" ADD CONSTRAINT "finding_review_cursors_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;