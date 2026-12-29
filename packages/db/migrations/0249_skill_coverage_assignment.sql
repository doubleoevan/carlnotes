SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "skill_extractions" DROP CONSTRAINT "skill_extractions_topic_id_topics_id_fk";
--> statement-breakpoint
ALTER TABLE "skill_extractions" ALTER COLUMN "topic_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "skill_extraction_calls" ADD COLUMN "incomplete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "skill_extractions" ADD CONSTRAINT "skill_extractions_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_extraction_assignment" ON "skill_extractions" USING btree ("name","topic_id","generation");