SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "repository_takeaway_feedback" (
	"takeaway_id" text NOT NULL,
	"user_id" text NOT NULL,
	"version" integer NOT NULL,
	"rating" "rating",
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repository_takeaway_feedback_takeaway_id_version_pk" PRIMARY KEY("takeaway_id","version"),
	CONSTRAINT "repository_takeaway_feedback_ciphertext" CHECK (("repository_takeaway_feedback"."note" like 'enc1:%' or "repository_takeaway_feedback"."note" like 'enc2:%'))
);
--> statement-breakpoint
CREATE TABLE "repository_takeaways" (
	"id" text PRIMARY KEY NOT NULL,
	"pool" text NOT NULL,
	"source_topic_id" text NOT NULL,
	"source_visibility" text NOT NULL,
	"tag" text NOT NULL,
	"identity" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"learned_sha" text NOT NULL,
	"outdated_sha" text,
	"outdated_at" timestamp with time zone,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repository_takeaways_ciphertext" CHECK ((("repository_takeaways"."evidence" #>> '{}') like 'enc1:%' or ("repository_takeaways"."evidence" #>> '{}') like 'enc2:%'))
);
--> statement-breakpoint
ALTER TABLE "repository_takeaway_feedback" ADD CONSTRAINT "repository_takeaway_feedback_takeaway_id_repository_takeaways_id_fk" FOREIGN KEY ("takeaway_id") REFERENCES "public"."repository_takeaways"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_takeaway_feedback" ADD CONSTRAINT "repository_takeaway_feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_takeaways" ADD CONSTRAINT "repository_takeaways_source_topic_id_topics_id_fk" FOREIGN KEY ("source_topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "repository_takeaway_feedback_actor_idx" ON "repository_takeaway_feedback" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "repository_takeaways_pool_idx" ON "repository_takeaways" USING btree ("pool","status");--> statement-breakpoint
CREATE INDEX "repository_takeaways_source_idx" ON "repository_takeaways" USING btree ("source_topic_id");