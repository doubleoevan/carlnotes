SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "inspection_reported_findings" (
	"inspection_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"revision" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_reported_findings_inspection_id_fingerprint_pk" PRIMARY KEY("inspection_id","fingerprint")
);
--> statement-breakpoint
CREATE TABLE "inspection_steps" (
	"inspection_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"step_key" text NOT NULL,
	"revision" integer NOT NULL,
	"cost" numeric(12, 6) DEFAULT '0' NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_steps_inspection_id_step_key_pk" PRIMARY KEY("inspection_id","step_key")
);
--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "progress_revision" integer;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "resumed_from" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "inherited_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "report_gaps" jsonb;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "recovery_metrics" jsonb;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "outage_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "email_state" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "terminal_event_sent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_reported_findings" ADD CONSTRAINT "inspection_reported_findings_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_reported_findings" ADD CONSTRAINT "inspection_reported_findings_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_steps" ADD CONSTRAINT "inspection_steps_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_steps" ADD CONSTRAINT "inspection_steps_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_reports_created" ON "inspection_reported_findings" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "inspection_steps_created" ON "inspection_steps" USING btree ("created_at");
