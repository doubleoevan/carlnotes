SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Use the latest completed guide and subsequent Scans. Show the first guide while it is still running.
CREATE OR REPLACE FUNCTION public.skill_coverage_counts(package_name text)
RETURNS TABLE(state text, amount integer) LANGUAGE sql STABLE
AS $$
  WITH assignment AS (
    SELECT p.name, p.generation, p.topic_id, (
      SELECT max(g.created_at) FROM skill_extractions g
      WHERE g.name=p.name AND g.generation=p.generation AND g.topic_id=p.topic_id
        AND g.scan_id IS NULL AND g.done_at IS NOT NULL
    ) AS guide_start
    FROM package_skills p WHERE p.name=package_name
  ), latest AS (
    SELECT DISTINCT ON (c.source->>'url', c.source->>'version', l.line) l.state, l.digest
    FROM assignment a
    JOIN skill_extractions e ON e.name=a.name AND e.generation=a.generation AND e.topic_id=a.topic_id
    JOIN skill_coverage_lines l ON l.extraction_id=e.id
    JOIN skill_extraction_calls c ON c.id=l.source_id
    WHERE a.guide_start IS NULL
       OR (e.created_at >= a.guide_start AND (e.scan_id IS NOT NULL OR e.done_at IS NOT NULL))
    ORDER BY c.source->>'url', c.source->>'version', l.line, l.created_at DESC, l.id DESC
  )
  SELECT latest.state, count(*)::integer FROM latest
  WHERE latest.state IN ('gap','disproved','refused','notTestable')
     OR (latest.state='superseded' AND latest.digest IS NOT NULL)
  GROUP BY latest.state
$$;--> statement-breakpoint
-- A guide can replace a previous one without adding a single coverage line.
CREATE FUNCTION public.refresh_guide_coverage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed_names text[];
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT array_agg(DISTINCT name) INTO changed_names FROM new_jobs
    WHERE scan_id IS NULL AND done_at IS NOT NULL;
  ELSE
    WITH changed AS (
      SELECT o.name AS previous_name,n.name AS current_name
      FROM old_jobs o JOIN new_jobs n USING(id)
      WHERE (o.name,o.topic_id,o.generation,o.created_at,o.scan_id,o.done_at IS NULL)
        IS DISTINCT FROM (n.name,n.topic_id,n.generation,n.created_at,n.scan_id,n.done_at IS NULL)
    )
    SELECT array_agg(name) INTO changed_names FROM (
      SELECT previous_name AS name FROM changed UNION SELECT current_name FROM changed
    ) packages;
  END IF;
  IF changed_names IS NOT NULL THEN
    PERFORM refresh_skill_coverage(changed_names);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER completed_guide_insert AFTER INSERT ON skill_extractions
REFERENCING NEW TABLE AS new_jobs FOR EACH STATEMENT EXECUTE FUNCTION refresh_guide_coverage();--> statement-breakpoint
CREATE TRIGGER completed_guide_update AFTER UPDATE ON skill_extractions
REFERENCING OLD TABLE AS old_jobs NEW TABLE AS new_jobs FOR EACH STATEMENT EXECUTE FUNCTION refresh_guide_coverage();--> statement-breakpoint
-- Only assignments with a completed guide can change the set of counted lines.
SELECT refresh_skill_coverage(ARRAY(
  SELECT DISTINCT name FROM skill_extractions WHERE scan_id IS NULL AND done_at IS NOT NULL
));
