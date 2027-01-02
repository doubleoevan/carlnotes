SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "topic_transfer_offers" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"topic_id" text NOT NULL,
	"sender_user_id" text NOT NULL,
	"recipient_user_id" text,
	"recipient_email" text,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"outcome" text,
	"recipient_seen_at" timestamp with time zone,
	"sender_seen_at" timestamp with time zone,
	CONSTRAINT "topic_transfer_offers_recipient" CHECK (num_nonnulls("topic_transfer_offers"."recipient_user_id", "topic_transfer_offers"."recipient_email") > 0),
	CONSTRAINT "topic_transfer_offers_outcome" CHECK (("topic_transfer_offers"."ended_at" is null) = ("topic_transfer_offers"."outcome" is null))
);
--> statement-breakpoint
-- No foreign key and no query uses this index. With it, a change of a Topic's owner would wait for every open insert
-- that references the Topic.
DROP INDEX "topics_id_owner_unique";--> statement-breakpoint
ALTER TABLE "topic_transfer_offers" ADD CONSTRAINT "topic_transfer_offers_topic_id_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_transfer_offers" ADD CONSTRAINT "topic_transfer_offers_sender_user_id_users_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_transfer_offers" ADD CONSTRAINT "topic_transfer_offers_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "topic_transfer_offers_open_topic_unique" ON "topic_transfer_offers" USING btree ("topic_id") WHERE "topic_transfer_offers"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "topic_transfer_offers_token_idx" ON "topic_transfer_offers" USING btree ("token");--> statement-breakpoint
CREATE INDEX "topic_transfer_offers_sender_idx" ON "topic_transfer_offers" USING btree ("sender_user_id","offered_at");--> statement-breakpoint
CREATE INDEX "topic_transfer_offers_recipient_user_idx" ON "topic_transfer_offers" USING btree ("recipient_user_id");--> statement-breakpoint
CREATE INDEX "topic_transfer_offers_recipient_email_idx" ON "topic_transfer_offers" USING btree ("recipient_email");--> statement-breakpoint
-- An offer changes the badges of its sender and of the person it names, by account or by a verified address.
CREATE FUNCTION bump_transfer_offer_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM bump_badge_versions(ARRAY[OLD.sender_user_id, NEW.sender_user_id, OLD.recipient_user_id, NEW.recipient_user_id] ||
		ARRAY(SELECT id FROM users WHERE email IN (OLD.recipient_email, NEW.recipient_email) AND email_verified));
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER topic_transfer_offers_badge_version AFTER INSERT OR UPDATE OR DELETE ON topic_transfer_offers
	FOR EACH ROW EXECUTE FUNCTION bump_transfer_offer_badge_versions();
