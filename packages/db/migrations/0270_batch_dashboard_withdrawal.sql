SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Custom SQL migration file, put your code below! --
CREATE OR REPLACE FUNCTION public.withdraw_platform_dashboard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  affected_topic text;
  was_public boolean;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'topics' THEN
      was_public := OLD.visibility = 'public' AND (OLD.team_id IS NULL OR EXISTS (SELECT 1 FROM teams WHERE id = OLD.team_id AND is_public));
      IF TG_OP = 'UPDATE' AND NEW.visibility = 'public' AND
        (NEW.team_id IS NULL OR EXISTS (SELECT 1 FROM teams WHERE id = NEW.team_id AND is_public)) AND NEW.name = OLD.name THEN RETURN NEW; END IF;
    WHEN 'teams' THEN
      was_public := OLD.is_public AND NOT NEW.is_public AND EXISTS (SELECT 1 FROM topics WHERE team_id = OLD.id AND visibility = 'public');
    WHEN 'topic_posts' THEN
      IF OLD.published_at IS NULL THEN RETURN OLD; END IF;
      affected_topic := OLD.topic_id;
    WHEN 'findings' THEN
      SELECT EXISTS (
        SELECT 1 FROM deleted_findings f JOIN topics t ON t.id = f.topic_id
        LEFT JOIN teams g ON g.id = t.team_id
        WHERE t.visibility = 'public' AND (t.team_id IS NULL OR g.is_public)
      ) INTO was_public;
    WHEN 'episodes' THEN
      IF OLD.status <> 'published' THEN RETURN OLD; END IF;
      affected_topic := OLD.topic_id;
    WHEN 'topic_videos' THEN
      IF OLD.status <> 'ready' OR OLD.film_key IS NULL THEN RETURN OLD; END IF;
      SELECT topic_id INTO affected_topic FROM episodes WHERE id = OLD.episode_id AND status = 'published';
  END CASE;
  IF affected_topic IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM topics t LEFT JOIN teams g ON g.id = t.team_id
      WHERE t.id = affected_topic AND t.visibility = 'public' AND (t.team_id IS NULL OR g.is_public)) INTO was_public;
  END IF;
  IF was_public THEN
    -- Each statement holds the same day-then-week locks as a snapshot publisher.
    INSERT INTO platform_dashboard_snapshots ("window") VALUES ('day'), ('week') ON CONFLICT DO NOTHING;
    PERFORM 1 FROM platform_dashboard_snapshots ORDER BY "window" FOR UPDATE;
    UPDATE platform_dashboard_snapshots SET generation = generation + 1, summary = NULL, series = NULL,
      content_hash = NULL, paragraph = NULL, paragraph_input_hash = NULL;
  END IF;
  RETURN NULL;
END $function$;
--> statement-breakpoint
DROP TRIGGER dashboard_finding_withdrawal ON findings;
--> statement-breakpoint
CREATE TRIGGER dashboard_finding_withdrawal AFTER DELETE ON findings
REFERENCING OLD TABLE AS deleted_findings
FOR EACH STATEMENT EXECUTE FUNCTION withdraw_platform_dashboard();
