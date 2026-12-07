SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- The previous release no longer reads the draft Fix Prompt tables. They existed only in this unreleased change.
CREATE TYPE "public"."inspection_fix_effort" AS ENUM('small', 'medium', 'large');--> statement-breakpoint
CREATE TYPE "public"."week_of_month" AS ENUM('first', 'second', 'third', 'last');--> statement-breakpoint
CREATE TYPE "public"."inspection_finding_severity" AS ENUM('critical', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TABLE "inspection_field_note_feedback" (
	"field_note_id" text NOT NULL,
	"user_id" text NOT NULL,
	"rating" "rating" NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_field_note_feedback_field_note_id_user_id_pk" PRIMARY KEY("field_note_id","user_id"),
	CONSTRAINT "inspection_field_note_feedback_ciphertext" CHECK (("inspection_field_note_feedback"."note" like 'enc1:%' or "inspection_field_note_feedback"."note" like 'enc2:%'))
);
--> statement-breakpoint
CREATE TABLE "inspection_field_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"first_inspection_id" text,
	"last_seen_inspection_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_field_notes_ciphertext" CHECK (("inspection_field_notes"."text" like 'enc1:%' or "inspection_field_notes"."text" like 'enc2:%'))
);
--> statement-breakpoint
CREATE TABLE "inspection_finding_ratings" (
	"inspection_finding_id" text NOT NULL,
	"user_id" text NOT NULL,
	"rating" "rating" NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_finding_ratings_inspection_finding_id_user_id_pk" PRIMARY KEY("inspection_finding_id","user_id"),
	CONSTRAINT "inspection_finding_ratings_ciphertext" CHECK (("inspection_finding_ratings"."note" like 'enc1:%' or "inspection_finding_ratings"."note" like 'enc2:%'))
);
--> statement-breakpoint
ALTER TABLE "fix_prompt_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fix_prompts" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "fix_prompt_events" CASCADE;--> statement-breakpoint
DROP TABLE "fix_prompts" CASCADE;--> statement-breakpoint
ALTER TABLE "finding_personal_annotations" DROP CONSTRAINT "finding_personal_annotations_ciphertext";--> statement-breakpoint
ALTER TABLE "personal_source_entries" DROP CONSTRAINT "personal_source_entries_ciphertext";--> statement-breakpoint
ALTER TABLE "personal_source_email_choices" DROP CONSTRAINT "personal_source_email_choices_ciphertext";--> statement-breakpoint
ALTER TABLE "personal_source_email_replies" DROP CONSTRAINT "personal_source_email_replies_ciphertext";--> statement-breakpoint
ALTER TABLE "personal_source_legacy_outputs" DROP CONSTRAINT "personal_source_legacy_outputs_ciphertext";--> statement-breakpoint
ALTER TABLE "topic_personal_source_contexts" DROP CONSTRAINT "topic_personal_source_contexts_ciphertext";--> statement-breakpoint
DROP INDEX "fix_prompt_model_recommendations_kind_case_position_unique";--> statement-breakpoint
ALTER TABLE "fix_prompt_model_recommendations" ADD COLUMN "fix_effort" "inspection_fix_effort" DEFAULT 'large' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "fix_effort" "inspection_fix_effort";--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "severity" "inspection_finding_severity" DEFAULT 'medium' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "is_on_hot_path" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD COLUMN "severity_rank" integer;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "commit_subject" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "inspected_line_count" integer;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "report_card" jsonb;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "module_count" integer;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "scheduled_week_of_month" "week_of_month" DEFAULT 'first' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_field_note_feedback" ADD CONSTRAINT "inspection_field_note_feedback_field_note_id_inspection_field_notes_id_fk" FOREIGN KEY ("field_note_id") REFERENCES "public"."inspection_field_notes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_field_note_feedback" ADD CONSTRAINT "inspection_field_note_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_field_notes" ADD CONSTRAINT "inspection_field_notes_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_field_notes" ADD CONSTRAINT "inspection_field_notes_first_inspection_id_inspections_id_fk" FOREIGN KEY ("first_inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_field_notes" ADD CONSTRAINT "inspection_field_notes_last_seen_inspection_id_inspections_id_fk" FOREIGN KEY ("last_seen_inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_finding_ratings" ADD CONSTRAINT "inspection_finding_ratings_inspection_finding_id_inspection_findings_id_fk" FOREIGN KEY ("inspection_finding_id") REFERENCES "public"."inspection_findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_finding_ratings" ADD CONSTRAINT "inspection_finding_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_field_note_feedback_user_idx" ON "inspection_field_note_feedback" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "inspection_field_notes_topic_status_idx" ON "inspection_field_notes" USING btree ("topic_id","status");--> statement-breakpoint
CREATE INDEX "inspection_field_notes_first_inspection_idx" ON "inspection_field_notes" USING btree ("first_inspection_id");--> statement-breakpoint
CREATE INDEX "inspection_field_notes_last_seen_inspection_idx" ON "inspection_field_notes" USING btree ("last_seen_inspection_id");--> statement-breakpoint
CREATE INDEX "inspection_finding_ratings_user_idx" ON "inspection_finding_ratings" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fix_prompt_model_recommendations_kind_case_effort_position_unique" ON "fix_prompt_model_recommendations" USING btree ("inspection_kind","case_name","fix_effort","position");--> statement-breakpoint
ALTER TABLE "inspection_finding_events" ADD CONSTRAINT "inspection_finding_events_ciphertext" CHECK (("inspection_finding_events"."reason" like 'enc1:%' or "inspection_finding_events"."reason" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_severity_rank_positive" CHECK ("inspection_findings"."severity_rank" >= 1);--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_ciphertext" CHECK (("inspection_findings"."file_path" like 'enc1:%' or "inspection_findings"."file_path" like 'enc2:%') and ("inspection_findings"."symbol_name" like 'enc1:%' or "inspection_findings"."symbol_name" like 'enc2:%') and ("inspection_findings"."mechanism" like 'enc1:%' or "inspection_findings"."mechanism" like 'enc2:%') and ("inspection_findings"."fix" like 'enc1:%' or "inspection_findings"."fix" like 'enc2:%') and ("inspection_findings"."fix_sketch" like 'enc1:%' or "inspection_findings"."fix_sketch" like 'enc2:%') and ("inspection_findings"."title" like 'enc1:%' or "inspection_findings"."title" like 'enc2:%') and ("inspection_findings"."note" like 'enc1:%' or "inspection_findings"."note" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_ciphertext" CHECK (("inspections"."commit_subject" like 'enc1:%' or "inspections"."commit_subject" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "finding_personal_annotations" ADD CONSTRAINT "finding_personal_annotations_ciphertext" CHECK (("finding_personal_annotations"."encrypted_text" like 'enc1:%' or "finding_personal_annotations"."encrypted_text" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "personal_source_entries" ADD CONSTRAINT "personal_source_entries_ciphertext" CHECK (("personal_source_entries"."encrypted_payload" like 'enc1:%' or "personal_source_entries"."encrypted_payload" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "personal_source_email_choices" ADD CONSTRAINT "personal_source_email_choices_ciphertext" CHECK (("personal_source_email_choices"."encrypted_topics" like 'enc1:%' or "personal_source_email_choices"."encrypted_topics" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "personal_source_email_replies" ADD CONSTRAINT "personal_source_email_replies_ciphertext" CHECK (("personal_source_email_replies"."encrypted_payload" like 'enc1:%' or "personal_source_email_replies"."encrypted_payload" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "personal_source_legacy_outputs" ADD CONSTRAINT "personal_source_legacy_outputs_ciphertext" CHECK (("personal_source_legacy_outputs"."encrypted_text" like 'enc1:%' or "personal_source_legacy_outputs"."encrypted_text" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "topic_personal_source_contexts" ADD CONSTRAINT "topic_personal_source_contexts_ciphertext" CHECK ("topic_personal_source_contexts"."encrypted_context" is null or ("topic_personal_source_contexts"."encrypted_context" like 'enc1:%' or "topic_personal_source_contexts"."encrypted_context" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "episode_chapters" ADD CONSTRAINT "episode_chapters_ciphertext" CHECK (("episode_chapters"."title" like 'enc1:%' or "episode_chapters"."title" like 'enc2:%') and ("episode_chapters"."source_url" like 'enc1:%' or "episode_chapters"."source_url" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_ciphertext" CHECK ((("episodes"."script" #>> '{}') like 'enc1:%' or ("episodes"."script" #>> '{}') like 'enc2:%') and (("episodes"."inspection_visuals" #>> '{}') like 'enc1:%' or ("episodes"."inspection_visuals" #>> '{}') like 'enc2:%') and ("episodes"."image_prompt" like 'enc1:%' or "episodes"."image_prompt" like 'enc2:%'));--> statement-breakpoint
ALTER TABLE "topic_videos" ADD CONSTRAINT "topic_videos_ciphertext" CHECK (("topic_videos"."image_prompt" like 'enc1:%' or "topic_videos"."image_prompt" like 'enc2:%'));--> statement-breakpoint
DROP TYPE "public"."fix_prompt_status";