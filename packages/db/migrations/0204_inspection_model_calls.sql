SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "inspection_model_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"inspection_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"receipt" text,
	"measurement" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inspection_model_calls" ADD CONSTRAINT "inspection_model_calls_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_model_calls_run_idx" ON "inspection_model_calls" USING btree ("inspection_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_model_calls_receipt_idx" ON "inspection_model_calls" USING btree ("inspection_id","receipt");