SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "recent_updates_video_recordings" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"kind" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"speech" "bytea",
	"duration_seconds" real,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "episodes" ADD COLUMN "music_bounds" jsonb;--> statement-breakpoint
ALTER TABLE "recent_updates_video_recordings" ADD CONSTRAINT "recent_updates_video_recordings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recent_updates_video_recordings_expiry_idx" ON "recent_updates_video_recordings" USING btree ("expires_at");