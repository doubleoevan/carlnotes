SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "skill_catalog_version" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"version" text NOT NULL,
	CONSTRAINT "skill_catalog_singleton" CHECK ("skill_catalog_version"."singleton")
);

--> statement-breakpoint
CREATE FUNCTION compute_skill_catalog_version() RETURNS text LANGUAGE sql STABLE AS $version$
  SELECT encode(sha256(convert_to(coalesce(string_agg(jsonb_build_array(
    p.topic_id, p.generation, s.confirmed, e.published, t.package_skill
  )::text, ',' ORDER BY e.id), ''), 'UTF8')), 'hex')
  FROM package_skills p
  JOIN topics t ON t.id=p.topic_id AND t.visibility='public'
  JOIN skill_publications s ON s.name=p.name
  JOIN skill_entries e ON e.name=p.name
  JOIN skill_entry_revisions r ON r.digest=e.published AND r.entry_id=e.id AND r."commit"=s.confirmed
  WHERE r.proof->>'head'=s.confirmed AND e.retired_at IS NULL AND r.proof IS NOT NULL AND r.failure IS NULL
$version$;
--> statement-breakpoint
CREATE FUNCTION refresh_skill_catalog_version() RETURNS trigger LANGUAGE plpgsql AS $refresh$
DECLARE
  digest text;
BEGIN
  -- Ignore writes to Topics without a package assignment.
  IF TG_TABLE_NAME='topics' THEN
    IF TG_OP='UPDATE' AND (OLD.id,OLD.visibility,OLD.package_skill) IS NOT DISTINCT FROM (NEW.id,NEW.visibility,NEW.package_skill) THEN
      RETURN NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM package_skills WHERE topic_id=coalesce(NEW.id,OLD.id)) THEN
      RETURN NULL;
    END IF;
  END IF;
  -- Serialize writers before reading the other transactions' committed entries.
  INSERT INTO skill_catalog_version(version) VALUES ('') ON CONFLICT DO NOTHING;
  PERFORM 1 FROM skill_catalog_version WHERE singleton FOR UPDATE;
  digest := compute_skill_catalog_version();
  UPDATE skill_catalog_version SET version=digest WHERE singleton AND version IS DISTINCT FROM digest;
  RETURN NULL;
END $refresh$;
--> statement-breakpoint
CREATE TRIGGER package_skills_catalog_version AFTER INSERT OR DELETE OR UPDATE OF name,topic_id,generation ON package_skills
FOR EACH STATEMENT EXECUTE FUNCTION refresh_skill_catalog_version();
--> statement-breakpoint
CREATE TRIGGER skill_publications_catalog_version AFTER INSERT OR DELETE OR UPDATE OF name,confirmed ON skill_publications
FOR EACH STATEMENT EXECUTE FUNCTION refresh_skill_catalog_version();
--> statement-breakpoint
CREATE TRIGGER skill_entries_catalog_version AFTER INSERT OR DELETE OR UPDATE OF id,name,published,retired_at ON skill_entries
FOR EACH STATEMENT EXECUTE FUNCTION refresh_skill_catalog_version();
--> statement-breakpoint
CREATE TRIGGER skill_entry_revisions_catalog_version AFTER INSERT OR DELETE OR UPDATE OF digest,entry_id,"commit",proof,failure ON skill_entry_revisions
FOR EACH STATEMENT EXECUTE FUNCTION refresh_skill_catalog_version();
--> statement-breakpoint
CREATE TRIGGER topics_catalog_version AFTER INSERT OR DELETE OR UPDATE OF id,visibility,package_skill ON topics
FOR EACH ROW EXECUTE FUNCTION refresh_skill_catalog_version();
--> statement-breakpoint
INSERT INTO skill_catalog_version(version) VALUES (compute_skill_catalog_version());
