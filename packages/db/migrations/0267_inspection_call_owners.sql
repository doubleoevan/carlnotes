SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "inspection_model_calls" ADD COLUMN IF NOT EXISTS "owner_id" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_model_calls_owner_started_idx" ON "inspection_model_calls" USING btree ("owner_id","started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_model_calls_pending_owner_idx" ON "inspection_model_calls" USING btree ("owner_id") WHERE "inspection_model_calls"."pending_cents">0;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspections_customer_holds_idx" ON "inspections" USING btree ("owner_id","id") WHERE "inspections"."inspection_payer"='customer' and "inspections"."customer_hold_cents">0 and
			("inspections"."status"='running' or ("inspections"."status"='succeeded' and "inspections"."stage"='recording' and "inspections"."progress_revision" is not null));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION set_inspection_call_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT owner_id INTO STRICT NEW.owner_id FROM inspections WHERE id = NEW.inspection_id;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER inspection_call_owner BEFORE INSERT OR UPDATE OF inspection_id ON inspection_model_calls
FOR EACH ROW EXECUTE FUNCTION set_inspection_call_owner();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS drizzle.pending_inspection_call_owners (id integer);
