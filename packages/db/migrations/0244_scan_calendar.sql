SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Each scan Topic keeps the time its rolling window has run at: its time, and a weekly Topic's day, from the start of
-- its last completed Scan, rounded down to the quarter hour, in UTC. A Topic with no completed Scan keeps 09:00, and an
-- inspection Topic keeps the time it already runs at.
UPDATE "topics" SET
	"scheduled_time" = (
		date_trunc('hour', "last_completed_scans"."started_at" AT TIME ZONE 'UTC')
		+ floor(extract(minute FROM "last_completed_scans"."started_at" AT TIME ZONE 'UTC') / 15) * interval '15 minutes'
	)::time,
	"scheduled_day_of_week" = CASE WHEN "topics"."frequency" = 'weekly'
		THEN (ARRAY['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'])[
			extract(dow FROM "last_completed_scans"."started_at" AT TIME ZONE 'UTC')::int + 1
		]::"day_of_week"
		ELSE "topics"."scheduled_day_of_week" END
FROM (
	SELECT "topic_id", max("started_at") AS "started_at" FROM "scans"
	WHERE "status" <> 'running' AND NOT ("status" = 'failed' AND "dispatched_at" IS NOT NULL AND "picked_up_at" IS NULL)
	GROUP BY "topic_id"
) AS "last_completed_scans"
WHERE "last_completed_scans"."topic_id" = "topics"."id" AND "topics"."inspection_kind" IS NULL;--> statement-breakpoint
CREATE TYPE "public"."schedule_change_kind" AS ENUM('move', 'skip', 'moveAll');--> statement-breakpoint
ALTER TYPE "public"."frequency" ADD VALUE 'biweekly';--> statement-breakpoint
ALTER TYPE "public"."frequency" ADD VALUE 'monthly';--> statement-breakpoint
ALTER TYPE "public"."week_of_month" ADD VALUE 'fourth' BEFORE 'last';--> statement-breakpoint
CREATE TABLE "scan_calendar_feed_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "schedule_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"topic_id" text NOT NULL,
	"user_id" text,
	"kind" "schedule_change_kind" NOT NULL,
	"scheduled_slot_date" date,
	"moved_to" timestamp with time zone,
	"previous" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN IF NOT EXISTS "scheduled_slot_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "scheduled_week_of_month" "week_of_month" DEFAULT 'first' NOT NULL,
	ADD COLUMN "scheduled_week_start" date,
	ADD COLUMN "scheduled_time_zone" text DEFAULT 'UTC' NOT NULL,
	ADD COLUMN "schedule_set_at" timestamp with time zone DEFAULT now() NOT NULL,
	ADD COLUMN "schedule_version" integer DEFAULT 0 NOT NULL,
	ADD COLUMN "schedule_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scan_calendar_feed_tokens" ADD CONSTRAINT "scan_calendar_feed_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_changes" ADD CONSTRAINT "schedule_changes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scan_calendar_feed_tokens_token_unique" ON "scan_calendar_feed_tokens" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "scan_calendar_feed_tokens_user_unique" ON "scan_calendar_feed_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_changes_topic_slot_unique" ON "schedule_changes" USING btree ("topic_id","scheduled_slot_date") WHERE "schedule_changes"."kind" <> 'moveAll';--> statement-breakpoint
CREATE INDEX "schedule_changes_topic_created_idx" ON "schedule_changes" USING btree ("topic_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scans_topic_scheduled_slot_idx" ON "scans" USING btree ("topic_id","scheduled_slot_at") WHERE "scans"."scheduled_slot_at" is not null;--> statement-breakpoint
