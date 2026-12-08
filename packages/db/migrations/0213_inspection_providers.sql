SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "inspection_connection_events" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"action" text NOT NULL,
	"provider" text NOT NULL,
	"version" integer NOT NULL,
	"model_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_event_model" CHECK (("inspection_connection_events"."model_id" like 'enc1:%' or "inspection_connection_events"."model_id" like 'enc2:%'))
);
--> statement-breakpoint
CREATE TABLE "inspection_connections" (
	"owner_id" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"provider" text NOT NULL,
	"credential" jsonb,
	"inventory" jsonb,
	"checked_at" timestamp with time zone,
	"stale" boolean DEFAULT true NOT NULL,
	"selected_model" text,
	"monthly_limit_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_connection_json" CHECK ((("inspection_connections"."credential" #>> '{}') like 'enc1:%' or ("inspection_connections"."credential" #>> '{}') like 'enc2:%') and (("inspection_connections"."inventory" #>> '{}') like 'enc1:%' or ("inspection_connections"."inventory" #>> '{}') like 'enc2:%')),
	CONSTRAINT "inspection_connection_selection" CHECK (("inspection_connections"."selected_model" like 'enc1:%' or "inspection_connections"."selected_model" like 'enc2:%')),
	CONSTRAINT "inspection_connection_limit" CHECK ("inspection_connections"."monthly_limit_cents">0 and "inspection_connections"."version">0)
);
--> statement-breakpoint
CREATE TABLE "inspection_execution_models" (
	"id" text PRIMARY KEY NOT NULL,
	"inspection_kind" "inspection_kind" NOT NULL,
	"provider" text NOT NULL,
	"model_id" text NOT NULL,
	"context" text NOT NULL,
	"version" text NOT NULL,
	"roles" jsonb NOT NULL,
	"efforts" jsonb NOT NULL,
	"passed" boolean NOT NULL,
	"recommended" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "inspection_payer" text DEFAULT 'platform' NOT NULL;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "provider_model_id" text;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "credential_version" integer;--> statement-breakpoint
ALTER TABLE "inspections" ADD COLUMN "customer_model_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_connection_events" ADD CONSTRAINT "inspection_connection_events_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_connections" ADD CONSTRAINT "inspection_connections_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_event_owner" ON "inspection_connection_events" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_execution_identity" ON "inspection_execution_models" USING btree ("inspection_kind","provider","model_id","context","version");--> statement-breakpoint
ALTER TABLE "inspections" ADD CONSTRAINT "inspection_provider_model" CHECK (("inspections"."provider_model_id" like 'enc1:%' or "inspections"."provider_model_id" like 'enc2:%'));