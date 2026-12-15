SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "inspection_chat_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"logical_call_id" text NOT NULL,
	"owner_id" text,
	"topic_id" text,
	"inspection_kind" "inspection_kind" NOT NULL,
	"role" text NOT NULL,
	"payer" text DEFAULT 'customer' NOT NULL,
	"provider" text NOT NULL,
	"provider_model_id" text NOT NULL,
	"credential_version" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"pending_cents" integer NOT NULL,
	"rates" jsonb NOT NULL,
	"tokens" jsonb,
	"cost_dollars" numeric,
	"receipt" text
);
--> statement-breakpoint
ALTER TABLE "inspection_chat_attempts" ADD CONSTRAINT "inspection_chat_attempts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_chat_attempts" ADD CONSTRAINT "inspection_chat_attempts_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_chat_owner_started_idx" ON "inspection_chat_attempts" USING btree ("owner_id","started_at");--> statement-breakpoint
CREATE INDEX "inspection_chat_topic_idx" ON "inspection_chat_attempts" USING btree ("topic_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_chat_receipt_idx" ON "inspection_chat_attempts" USING btree ("owner_id","provider","receipt");