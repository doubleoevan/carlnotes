SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TYPE "public"."inspection_kind" AS ENUM('performance');--> statement-breakpoint
CREATE TYPE "public"."episode_kind" AS ENUM('scan', 'inspection');--> statement-breakpoint
CREATE TYPE "public"."fix_prompt_status" AS ENUM('generating', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."inspection_dismissal_reason" AS ENUM('wontFix', 'falsePositive');--> statement-breakpoint
CREATE TYPE "public"."inspection_finding_event_kind" AS ENUM('reported', 'markedFixed', 'confirmedFixed', 'reopened', 'dismissed', 'restored');--> statement-breakpoint
CREATE TYPE "public"."inspection_finding_impact" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."inspection_finding_status" AS ENUM('reopened', 'open', 'fixedUnverified', 'fixed', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."inspection_pause_reason" AS ENUM('archived', 'unavailable', 'oversized');--> statement-breakpoint
CREATE TYPE "public"."inspection_stage" AS ENUM('pinning', 'snapshotting', 'reading', 'finding', 'comparing', 'recording', 'rendering', 'done');--> statement-breakpoint
CREATE TYPE "public"."inspection_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."inspection_trigger" AS ENUM('creation', 'manual', 'scheduled');--> statement-breakpoint
CREATE TABLE "fix_prompt_events" (
	"fix_prompt_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"line" text NOT NULL,
	"user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fix_prompt_events_fix_prompt_id_sequence_pk" PRIMARY KEY("fix_prompt_id","sequence")
);
--> statement-breakpoint
CREATE TABLE "fix_prompt_model_recommendations" (
	"id" text PRIMARY KEY NOT NULL,
	"inspection_kind" "inspection_kind" NOT NULL,
	"case_name" text NOT NULL,
	"position" integer NOT NULL,
	"coding_agent" text NOT NULL,
	"model_name" text NOT NULL,
	"effort_name" text NOT NULL,
	"note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" text
);
--> statement-breakpoint
CREATE TABLE "fix_prompts" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text,
	"inspection_finding_id" text,
	"inspection_kind" "inspection_kind" NOT NULL,
	"commit_sha" text NOT NULL,
	"case_name" text NOT NULL,
	"status" "fix_prompt_status" DEFAULT 'generating' NOT NULL,
	"failure_reason" text,
	"fields" jsonb,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"restarted_at" timestamp with time zone,
	"owner_id" text NOT NULL,
	"requested_by_user_id" text,
	"cost" numeric(12, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inspection_finding_events" (
	"id" text PRIMARY KEY NOT NULL,
	"inspection_finding_id" text NOT NULL,
	"kind" "inspection_finding_event_kind" NOT NULL,
	"user_id" text,
	"inspection_id" text,
	"commit_sha" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inspection_findings" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"finding_type" text NOT NULL,
	"file_path" text NOT NULL,
	"symbol_name" text NOT NULL,
	"start_line" integer NOT NULL,
	"end_line" integer NOT NULL,
	"focus_line" integer NOT NULL,
	"mechanism" text NOT NULL,
	"fix" text NOT NULL,
	"fix_sketch" text,
	"impact" "inspection_finding_impact" NOT NULL,
	"status" "inspection_finding_status" DEFAULT 'open' NOT NULL,
	"dismissal_reason" "inspection_dismissal_reason",
	"note" text,
	"first_inspection_id" text,
	"last_seen_inspection_id" text,
	"last_seen_commit_sha" text NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"symbol_lines_hash" text NOT NULL,
	"is_not_inspected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_findings_focus_line_in_range" CHECK ("inspection_findings"."start_line" <= "inspection_findings"."focus_line" and "inspection_findings"."focus_line" <= "inspection_findings"."end_line")
);
--> statement-breakpoint
CREATE TABLE "inspections" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text,
	"inspection_kind" "inspection_kind" NOT NULL,
	"trigger" "inspection_trigger" NOT NULL,
	"status" "inspection_status" DEFAULT 'running' NOT NULL,
	"failure_reason" text,
	"stage" "inspection_stage" DEFAULT 'pinning' NOT NULL,
	"commit_sha" text,
	"inspectable_bytes" bigint,
	"module_paths" text[],
	"repository_visibility" text NOT NULL,
	"github_owner" text NOT NULL,
	"owner_id" text NOT NULL,
	"started_by_user_id" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"findings_written_at" timestamp with time zone,
	"restarted_at" timestamp with time zone,
	"cost" numeric(12, 6) DEFAULT '0' NOT NULL,
	"is_pass_stopped_at_budget" boolean DEFAULT false NOT NULL,
	"finding_usage" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "topic_repositories" (
	"topic_id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"inspection_kind" "inspection_kind" NOT NULL,
	"github_repository_id" bigint NOT NULL,
	"github_owner" text NOT NULL,
	"github_name" text NOT NULL,
	"default_branch" text NOT NULL,
	"repository_visibility" text NOT NULL,
	"module_paths" text[],
	"inspectable_bytes" bigint NOT NULL,
	"inspected_commit_sha" text,
	"commit_checked_at" timestamp with time zone,
	"budget_notice_sent_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"pause_reason" "inspection_pause_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "topic_repositories_pause_complete" CHECK (("topic_repositories"."paused_at" is null) = ("topic_repositories"."pause_reason" is null))
);
--> statement-breakpoint
ALTER TABLE "episode_chapters" ALTER COLUMN "resource_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "episode_chapters" ADD COLUMN "inspection_finding_id" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "kind" "episode_kind" DEFAULT 'scan' NOT NULL;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "inspection_id" text;--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "inspection_visuals" jsonb;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "inspection_kind" "inspection_kind";--> statement-breakpoint
ALTER TABLE "fix_prompt_events" ADD CONSTRAINT "fix_prompt_events_fix_prompt_id_fix_prompts_id_fk" FOREIGN KEY ("fix_prompt_id") REFERENCES "public"."fix_prompts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_prompt_events" ADD CONSTRAINT "fix_prompt_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_prompt_model_recommendations" ADD CONSTRAINT "fix_prompt_model_recommendations_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_prompts" ADD CONSTRAINT "fix_prompts_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_prompts" ADD CONSTRAINT "fix_prompts_inspection_finding_id_inspection_findings_id_fk" FOREIGN KEY ("inspection_finding_id") REFERENCES "public"."inspection_findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_prompts" ADD CONSTRAINT "fix_prompts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_prompts" ADD CONSTRAINT "fix_prompts_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_finding_events" ADD CONSTRAINT "inspection_finding_events_inspection_finding_id_inspection_findings_id_fk" FOREIGN KEY ("inspection_finding_id") REFERENCES "public"."inspection_findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_finding_events" ADD CONSTRAINT "inspection_finding_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_finding_events" ADD CONSTRAINT "inspection_finding_events_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_first_inspection_id_inspections_id_fk" FOREIGN KEY ("first_inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_findings" ADD CONSTRAINT "inspection_findings_last_seen_inspection_id_inspections_id_fk" FOREIGN KEY ("last_seen_inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "topic_repositories_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "topic_repositories_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fix_prompt_events_user_idx" ON "fix_prompt_events" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fix_prompt_model_recommendations_kind_case_position_unique" ON "fix_prompt_model_recommendations" USING btree ("inspection_kind","case_name","position");--> statement-breakpoint
CREATE UNIQUE INDEX "fix_prompts_finding_commit_case_unique" ON "fix_prompts" USING btree ("inspection_finding_id","commit_sha","case_name");--> statement-breakpoint
CREATE INDEX "fix_prompts_owner_started_idx" ON "fix_prompts" USING btree ("owner_id","started_at");--> statement-breakpoint
CREATE INDEX "fix_prompts_topic_idx" ON "fix_prompts" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "fix_prompts_generating_started_idx" ON "fix_prompts" USING btree ("started_at") WHERE "fix_prompts"."status" = 'generating';--> statement-breakpoint
CREATE INDEX "inspection_finding_events_finding_created_idx" ON "inspection_finding_events" USING btree ("inspection_finding_id","created_at");--> statement-breakpoint
CREATE INDEX "inspection_finding_events_user_idx" ON "inspection_finding_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "inspection_finding_events_inspection_idx" ON "inspection_finding_events" USING btree ("inspection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_findings_topic_fingerprint_unique" ON "inspection_findings" USING btree ("topic_id","fingerprint");--> statement-breakpoint
CREATE INDEX "inspection_findings_topic_status_idx" ON "inspection_findings" USING btree ("topic_id","status");--> statement-breakpoint
CREATE INDEX "inspection_findings_first_inspection_idx" ON "inspection_findings" USING btree ("first_inspection_id");--> statement-breakpoint
CREATE INDEX "inspection_findings_last_seen_inspection_idx" ON "inspection_findings" USING btree ("last_seen_inspection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspections_topic_running_unique" ON "inspections" USING btree ("topic_id") WHERE "inspections"."status" = 'running';--> statement-breakpoint
CREATE INDEX "inspections_topic_started_idx" ON "inspections" USING btree ("topic_id","started_at");--> statement-breakpoint
CREATE INDEX "inspections_owner_started_idx" ON "inspections" USING btree ("owner_id","started_at");--> statement-breakpoint
CREATE INDEX "inspections_running_started_idx" ON "inspections" USING btree ("started_at") WHERE "inspections"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "topic_repositories_owner_repository_kind_unique" ON "topic_repositories" USING btree ("owner_id","github_repository_id","inspection_kind");--> statement-breakpoint
ALTER TABLE "episode_chapters" ADD CONSTRAINT "episode_chapters_inspection_finding_id_inspection_findings_id_fk" FOREIGN KEY ("inspection_finding_id") REFERENCES "public"."inspection_findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_inspection_id_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "episode_chapters_inspection_finding_id_idx" ON "episode_chapters" USING btree ("inspection_finding_id");--> statement-breakpoint
CREATE UNIQUE INDEX "episodes_inspection_unique" ON "episodes" USING btree ("inspection_id");--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_kind_reference" CHECK (("episodes"."kind" = 'scan' and "episodes"."inspection_id" is null) or ("episodes"."kind" = 'inspection' and "episodes"."scan_id" is null));--> statement-breakpoint
INSERT INTO "fix_prompt_model_recommendations" ("id", "inspection_kind", "case_name", "position", "coding_agent", "model_name", "effort_name", "note") VALUES
	(gen_random_uuid()::text, 'performance', 'default', 0, 'Claude Code', 'Fable 5.2', 'high', NULL),
	(gen_random_uuid()::text, 'performance', 'default', 1, 'Codex', 'GPT-6 Astra', 'extra high', NULL),
	(gen_random_uuid()::text, 'performance', 'default', 2, 'Claude Code', 'Opus 5.5', 'extra high', 'without Fable access')
ON CONFLICT DO NOTHING;
