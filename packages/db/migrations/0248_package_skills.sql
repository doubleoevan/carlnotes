SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "package_skills" (
	"name" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"topic_id" text,
	"generation" integer DEFAULT 1 NOT NULL,
	"next_release_check" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "package_skills_slug_unique" UNIQUE("slug"),
	CONSTRAINT "package_skills_topic_id_unique" UNIQUE("topic_id")
);
--> statement-breakpoint
CREATE TABLE "skill_coverage_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"extraction_id" text NOT NULL,
	"source_id" text NOT NULL,
	"line" text NOT NULL,
	"proposal" jsonb,
	"digest" text,
	"state" text NOT NULL,
	"reason" text,
	"observations" jsonb,
	"validation_used" boolean DEFAULT false NOT NULL,
	"check_used" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"api" text NOT NULL,
	"desired" text,
	"published" text,
	"replaces" text,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_entry_revisions" (
	"digest" text PRIMARY KEY NOT NULL,
	"entry_id" text NOT NULL,
	"entry" jsonb NOT NULL,
	"evidence" text NOT NULL,
	"failure" text,
	"proof" jsonb,
	"commit" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_extraction_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"extraction_id" text NOT NULL,
	"source" jsonb,
	"hold" double precision NOT NULL,
	"cost" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_extractions" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"topic_id" text NOT NULL,
	"generation" integer NOT NULL,
	"scan_id" text,
	"budget" double precision NOT NULL,
	"spent" double precision DEFAULT 0 NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"gaps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_extractions_scan_id_unique" UNIQUE("scan_id")
);
--> statement-breakpoint
CREATE TABLE "skill_publications" (
	"name" text PRIMARY KEY NOT NULL,
	"repository_id" integer,
	"pull_request" integer,
	"head" text,
	"base" text,
	"confirmed" text,
	"blocker" text,
	"next_run" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "topics"
	ADD COLUMN "package_skill" jsonb,
	ADD COLUMN "skill_version" integer DEFAULT 0 NOT NULL,
	ADD COLUMN "skill_content_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "package_skills" ADD CONSTRAINT "package_skills_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_coverage_lines" ADD CONSTRAINT "skill_coverage_lines_extraction_id_skill_extractions_id_fk" FOREIGN KEY ("extraction_id") REFERENCES "public"."skill_extractions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_coverage_lines" ADD CONSTRAINT "skill_coverage_lines_source_id_skill_extraction_calls_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."skill_extraction_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_entries" ADD CONSTRAINT "skill_entries_name_package_skills_name_fk" FOREIGN KEY ("name") REFERENCES "public"."package_skills"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_entry_revisions" ADD CONSTRAINT "skill_entry_revisions_entry_id_skill_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."skill_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_extraction_calls" ADD CONSTRAINT "skill_extraction_calls_extraction_id_skill_extractions_id_fk" FOREIGN KEY ("extraction_id") REFERENCES "public"."skill_extractions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_extractions" ADD CONSTRAINT "skill_extractions_name_package_skills_name_fk" FOREIGN KEY ("name") REFERENCES "public"."package_skills"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_extractions" ADD CONSTRAINT "skill_extractions_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_publications" ADD CONSTRAINT "skill_publications_name_package_skills_name_fk" FOREIGN KEY ("name") REFERENCES "public"."package_skills"("name") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "skill_release_due" ON "package_skills" USING btree ("next_release_check");--> statement-breakpoint
CREATE INDEX "skill_coverage_extraction" ON "skill_coverage_lines" USING btree ("extraction_id","state");--> statement-breakpoint
CREATE INDEX "skill_coverage_digest" ON "skill_coverage_lines" USING btree ("digest");--> statement-breakpoint
CREATE INDEX "skill_coverage_repair" ON "skill_coverage_lines" USING btree ("state","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_entry_api" ON "skill_entries" USING btree ("name","api");--> statement-breakpoint
CREATE INDEX "skill_entry_history" ON "skill_entry_revisions" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "skill_extraction_holds" ON "skill_extraction_calls" USING btree ("extraction_id");--> statement-breakpoint
CREATE INDEX "skill_extraction_pending" ON "skill_extractions" USING btree ("done_at","updated_at");--> statement-breakpoint
CREATE INDEX "skill_publications_due" ON "skill_publications" USING btree ("next_run");