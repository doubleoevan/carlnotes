SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "finding_counts" jsonb;--> statement-breakpoint
ALTER TABLE "topic_email_sends" ADD COLUMN "inspection_id" text;--> statement-breakpoint
ALTER TABLE "topic_email_sends" ADD CONSTRAINT "topic_email_sends_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "topic_email_sends_inspection_recipient_unique" ON "topic_email_sends" USING btree ("inspection_id","recipient_user_id");