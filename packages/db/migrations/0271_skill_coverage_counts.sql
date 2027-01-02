SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "package_skills" ADD COLUMN IF NOT EXISTS "coverage_generation" integer;--> statement-breakpoint
ALTER TABLE "package_skills" ADD COLUMN IF NOT EXISTS "coverage_topic_id" text;--> statement-breakpoint
ALTER TABLE "package_skills" ADD COLUMN IF NOT EXISTS "coverage_counts" jsonb;
--> statement-breakpoint
CREATE FUNCTION skill_coverage_counts(package_name text) RETURNS TABLE(state text, amount integer)
LANGUAGE sql STABLE AS $counts$
  SELECT latest.state, count(*)::integer
  FROM (
    SELECT DISTINCT ON (c.source->>'url', c.source->>'version', l.line) l.state, l.digest
    FROM package_skills p
    JOIN skill_extractions e ON e.name=p.name AND e.generation=p.generation AND e.topic_id=p.topic_id
    JOIN skill_coverage_lines l ON l.extraction_id=e.id
    JOIN skill_extraction_calls c ON c.id=l.source_id
    WHERE p.name=package_name
    ORDER BY c.source->>'url', c.source->>'version', l.line, l.created_at DESC, l.id DESC
  ) latest
  WHERE latest.state IN ('gap','disproved','refused','notTestable')
     OR (latest.state='superseded' AND latest.digest IS NOT NULL)
  GROUP BY latest.state
$counts$;
--> statement-breakpoint
CREATE FUNCTION refresh_skill_coverage(package_names text[]) RETURNS void
LANGUAGE plpgsql AS $refresh$
DECLARE
  package_name text;
BEGIN
  -- Serialize retries for each assignment, then take a fresh snapshot of the committed lines.
  FOR package_name IN SELECT name FROM package_skills WHERE name=ANY(package_names)
    ORDER BY name FOR NO KEY UPDATE
  LOOP
    UPDATE package_skills SET coverage_topic_id=topic_id, coverage_generation=generation,
      coverage_counts=coalesce((SELECT jsonb_object_agg(state,amount) FROM skill_coverage_counts(package_name)), '{}'::jsonb)
      WHERE name=package_name;
  END LOOP;
END $refresh$;
--> statement-breakpoint
CREATE FUNCTION refresh_changed_skill_coverage() RETURNS trigger LANGUAGE plpgsql AS $trigger$
BEGIN
  IF TG_TABLE_NAME='skill_extractions' THEN
    -- A cascade removes the extraction before its coverage lines.
    PERFORM refresh_skill_coverage(ARRAY(SELECT DISTINCT name FROM old_rows));
  ELSIF TG_OP='INSERT' THEN
    PERFORM refresh_skill_coverage(ARRAY(SELECT DISTINCT e.name FROM new_rows r JOIN skill_extractions e ON e.id=r.extraction_id));
  ELSIF TG_OP='DELETE' THEN
    PERFORM refresh_skill_coverage(ARRAY(SELECT DISTINCT e.name FROM old_rows r JOIN skill_extractions e ON e.id=r.extraction_id));
  ELSE
    PERFORM refresh_skill_coverage(ARRAY(
      SELECT DISTINCT e.name FROM skill_extractions e JOIN (
        SELECT extraction_id FROM old_rows UNION SELECT extraction_id FROM new_rows
      ) r ON e.id=r.extraction_id
    ));
  END IF;
  RETURN NULL;
END $trigger$;
--> statement-breakpoint
CREATE TRIGGER skill_coverage_insert AFTER INSERT ON skill_coverage_lines
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION refresh_changed_skill_coverage();
--> statement-breakpoint
CREATE TRIGGER skill_coverage_update AFTER UPDATE ON skill_coverage_lines
REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION refresh_changed_skill_coverage();
--> statement-breakpoint
CREATE TRIGGER skill_coverage_delete AFTER DELETE ON skill_coverage_lines
REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION refresh_changed_skill_coverage();
--> statement-breakpoint
CREATE TRIGGER removed_skill_extractions AFTER DELETE ON skill_extractions
REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION refresh_changed_skill_coverage();
--> statement-breakpoint
CREATE FUNCTION refresh_skill_assignment_coverage() RETURNS trigger LANGUAGE plpgsql AS $assignment$
BEGIN
  PERFORM refresh_skill_coverage(ARRAY[NEW.name]);
  RETURN NULL;
END $assignment$;
--> statement-breakpoint
CREATE TRIGGER changed_skill_assignment AFTER UPDATE OF generation,topic_id ON package_skills
FOR EACH ROW WHEN (OLD.generation IS DISTINCT FROM NEW.generation OR OLD.topic_id IS DISTINCT FROM NEW.topic_id)
EXECUTE FUNCTION refresh_skill_assignment_coverage();
--> statement-breakpoint
SELECT refresh_skill_coverage(ARRAY(SELECT name FROM package_skills));
