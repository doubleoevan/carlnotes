SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Custom SQL migration file, put your code below! --
-- Resolve linked Teams without enumerating their members.
CREATE FUNCTION note_badge_scopes(note_row notes) RETURNS SETOF text LANGUAGE sql STABLE AS $$
	SELECT 'user:' || note_row.owner_user_id
	UNION ALL
	SELECT 'team:' || linked.team_id FROM (
		SELECT note_row.team_id
		UNION ALL SELECT t.team_id FROM topics t WHERE t.id = note_row.topic_id
		UNION ALL SELECT tt.team_id FROM team_topics tt WHERE tt.topic_id = note_row.topic_id
	) AS linked WHERE note_row.visibility <> 'private' AND linked.team_id IS NOT NULL;
$$;
--> statement-breakpoint
-- Keep the old writers until the last account-only reader has drained.
CREATE FUNCTION renew_note_badges(previous_note notes, next_note notes) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM badge_versions WHERE scope = 'mode:team-note-badges') THEN
		PERFORM bump_badge_versions(ARRAY(SELECT note_badge_readers(previous_note) UNION SELECT note_badge_readers(next_note)));
		RETURN;
	END IF;

	INSERT INTO badge_versions(scope)
	SELECT DISTINCT target FROM (
		SELECT note_badge_scopes(previous_note) AS target
		UNION ALL SELECT note_badge_scopes(next_note)
	) changed WHERE target IS NOT NULL ORDER BY 1
	ON CONFLICT(scope) DO UPDATE SET version=gen_random_uuid();
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION bump_note_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM renew_note_badges(OLD, NEW);
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION bump_note_comment_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	previous_note notes;
	next_note notes;
BEGIN
	SELECT id,owner_user_id,visibility,team_id,topic_id
	INTO previous_note.id,previous_note.owner_user_id,previous_note.visibility,previous_note.team_id,previous_note.topic_id
	FROM notes WHERE id=OLD.note_id;
	IF NEW.note_id IS DISTINCT FROM OLD.note_id THEN
		SELECT id,owner_user_id,visibility,team_id,topic_id
		INTO next_note.id,next_note.owner_user_id,next_note.visibility,next_note.team_id,next_note.topic_id
		FROM notes WHERE id=NEW.note_id;
	END IF;
	PERFORM renew_note_badges(previous_note, next_note);
	RETURN NULL;
END
$$;
--> statement-breakpoint
DROP TRIGGER notes_badge_version ON notes;
--> statement-breakpoint
CREATE TRIGGER notes_badge_version AFTER INSERT OR DELETE ON notes
	FOR EACH ROW EXECUTE FUNCTION bump_note_badge_versions();
--> statement-breakpoint
CREATE TRIGGER notes_badge_update AFTER UPDATE ON notes FOR EACH ROW
	WHEN ((OLD.id, OLD.name, OLD.owner_user_id, OLD.visibility, OLD.team_id, OLD.topic_id, OLD.body_edited_at, OLD.last_editor_user_id)
		IS DISTINCT FROM
		(NEW.id, NEW.name, NEW.owner_user_id, NEW.visibility, NEW.team_id, NEW.topic_id, NEW.body_edited_at, NEW.last_editor_user_id))
	EXECUTE FUNCTION bump_note_badge_versions();
