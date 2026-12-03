SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "site_dashboard_snapshots" (
	"window" text PRIMARY KEY NOT NULL,
	"generation" integer DEFAULT 0 NOT NULL,
	"day" date,
	"content_hash" text,
	"summary" jsonb,
	"series" jsonb,
	"paragraph_input_hash" text,
	"paragraph" text
);
