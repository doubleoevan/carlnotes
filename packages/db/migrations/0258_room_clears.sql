SET LOCAL lock_timeout = '3s';--> statement-breakpoint
--> statement-breakpoint
CREATE TABLE "room_clears" (
	"team_id" text NOT NULL,
	"scope" text NOT NULL,
	"through_message_id" bigint,
	CONSTRAINT "room_clears_team_id_scope_pk" PRIMARY KEY("team_id","scope")
);
--> statement-breakpoint
ALTER TABLE "room_clears" ADD CONSTRAINT "room_clears_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
