SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "dashboard_snapshot_generations" (
	"dashboard_kind" "dashboard_kind" NOT NULL,
	"subject_id" text NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "dashboard_snapshot_generations_dashboard_kind_subject_id_pk" PRIMARY KEY("dashboard_kind","subject_id")
);
--> statement-breakpoint
-- Withdraw both windows before a public source can leave its existing audience.
CREATE FUNCTION withdraw_platform_dashboard() RETURNS trigger LANGUAGE plpgsql AS $$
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
      affected_topic := OLD.topic_id;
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
END $$;
--> statement-breakpoint
CREATE TRIGGER dashboard_topic_withdrawal AFTER UPDATE OF visibility, team_id, name OR DELETE ON topics
FOR EACH ROW EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_team_withdrawal AFTER UPDATE OF is_public ON teams
FOR EACH ROW WHEN (OLD.is_public AND NOT NEW.is_public) EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_post_withdrawal AFTER DELETE ON topic_posts
FOR EACH ROW WHEN (OLD.published_at IS NOT NULL) EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_post_revision AFTER UPDATE OF published_at, title ON topic_posts
FOR EACH ROW WHEN (OLD.published_at IS NOT NULL AND (NEW.published_at IS NULL OR OLD.title IS DISTINCT FROM NEW.title)) EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_finding_withdrawal AFTER DELETE ON findings
FOR EACH ROW EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_episode_withdrawal AFTER DELETE ON episodes
FOR EACH ROW WHEN (OLD.status = 'published') EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_episode_revision AFTER UPDATE OF status, title, topic_id ON episodes
FOR EACH ROW WHEN (OLD.status = 'published' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.title IS DISTINCT FROM NEW.title OR OLD.topic_id IS DISTINCT FROM NEW.topic_id)) EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_film_withdrawal AFTER DELETE ON topic_videos
FOR EACH ROW WHEN (OLD.status = 'ready' AND OLD.film_key IS NOT NULL) EXECUTE FUNCTION withdraw_platform_dashboard();
--> statement-breakpoint
CREATE TRIGGER dashboard_film_revision AFTER UPDATE OF status, film_key ON topic_videos
FOR EACH ROW WHEN (OLD.status = 'ready' AND OLD.film_key IS NOT NULL AND (NEW.status <> 'ready' OR NEW.film_key IS NULL)) EXECUTE FUNCTION withdraw_platform_dashboard();
