SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "topic_memory_reviews" (
	"scan_id" text PRIMARY KEY NOT NULL,
	"topic_id" text NOT NULL,
	"input_hash" text NOT NULL,
	"progress" jsonb NOT NULL,
	CONSTRAINT "topic_memory_reviews_ciphertext" CHECK ((("topic_memory_reviews"."progress" #>> '{}') like 'enc1:%' or ("topic_memory_reviews"."progress" #>> '{}') like 'enc2:%'))
);
--> statement-breakpoint
ALTER TABLE "topic_memory_reviews" ADD CONSTRAINT "topic_memory_reviews_scan_id_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_memory_reviews" ADD CONSTRAINT "topic_memory_reviews_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "topic_memory_reviews_topic_idx" ON "topic_memory_reviews" USING btree ("topic_id");