SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "github_app_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "github_repository_grants" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"installation_id" bigint NOT NULL,
	"github_repository_id" bigint NOT NULL,
	"full_name" text NOT NULL,
	"is_private" boolean NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_grant_ciphertext" CHECK (("github_repository_grants"."full_name" like 'enc1:%' or "github_repository_grants"."full_name" like 'enc2:%'))
);
--> statement-breakpoint
CREATE TABLE "github_setup_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"installation_id" bigint,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD COLUMN "github_grant_id" text;--> statement-breakpoint
ALTER TABLE "github_repository_grants" ADD CONSTRAINT "github_repository_grants_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_setup_states" ADD CONSTRAINT "github_setup_states_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "github_owner_repository_idx" ON "github_repository_grants" USING btree ("owner_id","github_repository_id");--> statement-breakpoint
CREATE INDEX "github_installation_idx" ON "github_repository_grants" USING btree ("installation_id");--> statement-breakpoint
CREATE INDEX "github_setup_expiry_idx" ON "github_setup_states" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "topic_repositories" ADD CONSTRAINT "topic_repositories_github_grant_id_github_repository_grants_id_fk" FOREIGN KEY ("github_grant_id") REFERENCES "public"."github_repository_grants"("id") ON DELETE restrict ON UPDATE no action;