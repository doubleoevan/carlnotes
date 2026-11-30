SET LOCAL lock_timeout = '3s';--> statement-breakpoint
CREATE TABLE "badge_versions" (
	"scope" text PRIMARY KEY NOT NULL,
	"version" uuid DEFAULT gen_random_uuid() NOT NULL
);

--> statement-breakpoint
-- Keep old Redis entries unreachable even if Redis is offline when access changes.
CREATE FUNCTION bump_badge_versions(account_ids text[]) RETURNS void LANGUAGE sql AS $$
	INSERT INTO badge_versions (scope)
	SELECT DISTINCT 'user:' || id FROM unnest(account_ids) AS accounts(id)
	WHERE id IS NOT NULL ORDER BY 1
	ON CONFLICT (scope) DO UPDATE SET version = gen_random_uuid();
$$;
--> statement-breakpoint
CREATE FUNCTION bump_named_badge_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	INSERT INTO badge_versions (scope) VALUES (TG_ARGV[0])
	ON CONFLICT (scope) DO UPDATE SET version = gen_random_uuid();
	RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Membership, subscription, block, and read changes affect the accounts named by the changed rows.
CREATE FUNCTION bump_account_badge_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM bump_badge_versions(ARRAY[to_jsonb(OLD)->>TG_ARGV[0], to_jsonb(NEW)->>TG_ARGV[0], to_jsonb(OLD)->>TG_ARGV[1], to_jsonb(NEW)->>TG_ARGV[1]]);
	RETURN NULL;
END;
$$;
--> statement-breakpoint
-- An email invitation belongs to the current verified holder, even if the address changed accounts since sending.
CREATE FUNCTION bump_invite_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM bump_badge_versions(ARRAY[OLD.invited_user_id, NEW.invited_user_id] ||
		ARRAY(SELECT id FROM users WHERE email IN (OLD.email, NEW.email) AND email_verified));
	RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Unrelated accounts keep their warm entries while a note is being edited.
CREATE FUNCTION note_badge_readers(note_row notes) RETURNS SETOF text LANGUAGE sql STABLE AS $$
	SELECT note_row.owner_user_id
	UNION
	SELECT m.user_id FROM team_members m
	WHERE note_row.visibility <> 'private' AND m.is_active AND m.team_id IN (
		SELECT note_row.team_id
		UNION ALL SELECT t.team_id FROM topics t WHERE t.id = note_row.topic_id
		UNION ALL SELECT tt.team_id FROM team_topics tt WHERE tt.topic_id = note_row.topic_id
	);
$$;
--> statement-breakpoint
CREATE FUNCTION bump_note_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM bump_badge_versions(ARRAY(SELECT note_badge_readers(OLD) UNION SELECT note_badge_readers(NEW)));
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION bump_note_comment_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM bump_badge_versions(ARRAY(SELECT note_badge_readers(n) FROM notes n WHERE n.id IN (OLD.note_id, NEW.note_id)));
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER notes_badge_version AFTER INSERT OR UPDATE OR DELETE ON notes
	FOR EACH ROW EXECUTE FUNCTION bump_note_badge_versions();
--> statement-breakpoint
CREATE TRIGGER note_comments_badge_version AFTER INSERT OR UPDATE OR DELETE ON note_comments
	FOR EACH ROW EXECUTE FUNCTION bump_note_comment_badge_versions();
--> statement-breakpoint
CREATE TRIGGER note_reads_badge_version AFTER INSERT OR UPDATE OR DELETE ON note_reads
	FOR EACH ROW EXECUTE FUNCTION bump_account_badge_version('user_id');
--> statement-breakpoint
CREATE TRIGGER team_members_badge_version AFTER INSERT OR UPDATE OF user_id, team_id, is_active OR DELETE ON team_members
	FOR EACH ROW EXECUTE FUNCTION bump_account_badge_version('user_id');
--> statement-breakpoint
CREATE TRIGGER subscriptions_badge_version AFTER INSERT OR DELETE OR UPDATE OF topic_id, subscriber_user_id ON subscriptions
	FOR EACH ROW EXECUTE FUNCTION bump_account_badge_version('subscriber_user_id');
--> statement-breakpoint
CREATE TRIGGER user_blocks_badge_version AFTER INSERT OR DELETE ON user_blocks
	FOR EACH ROW EXECUTE FUNCTION bump_account_badge_version('blocker_user_id', 'blocked_user_id');
--> statement-breakpoint
CREATE TRIGGER invites_badge_version AFTER INSERT OR UPDATE OR DELETE ON invites
	FOR EACH ROW EXECUTE FUNCTION bump_invite_badge_versions();
--> statement-breakpoint
CREATE TRIGGER users_identity_badge_version AFTER UPDATE OF email, email_verified ON users
	FOR EACH ROW WHEN (OLD.email IS DISTINCT FROM NEW.email OR OLD.email_verified IS DISTINCT FROM NEW.email_verified) EXECUTE FUNCTION bump_account_badge_version('id');
--> statement-breakpoint
CREATE TRIGGER users_badge_version AFTER UPDATE OF username, admin_blocked_at ON users
	FOR EACH ROW WHEN (OLD.username IS DISTINCT FROM NEW.username OR OLD.admin_blocked_at IS DISTINCT FROM NEW.admin_blocked_at) EXECUTE FUNCTION bump_named_badge_version('shared');
--> statement-breakpoint
CREATE TRIGGER users_deleted_badge_version AFTER DELETE ON users
	FOR EACH ROW EXECUTE FUNCTION bump_named_badge_version('shared');
--> statement-breakpoint
CREATE TRIGGER topics_badge_version AFTER UPDATE OF name, visibility, team_id, owner_id ON topics
	FOR EACH ROW WHEN ((OLD.name, OLD.visibility, OLD.team_id, OLD.owner_id) IS DISTINCT FROM (NEW.name, NEW.visibility, NEW.team_id, NEW.owner_id)) EXECUTE FUNCTION bump_named_badge_version('shared');
--> statement-breakpoint
CREATE TRIGGER topics_deleted_badge_version AFTER DELETE ON topics
	FOR EACH ROW EXECUTE FUNCTION bump_named_badge_version('shared');
--> statement-breakpoint
CREATE TRIGGER team_topics_badge_version AFTER INSERT OR UPDATE OR DELETE ON team_topics
	FOR EACH ROW EXECUTE FUNCTION bump_named_badge_version('shared');
--> statement-breakpoint
CREATE TRIGGER teams_badge_version AFTER UPDATE OF name OR DELETE ON teams
	FOR EACH ROW EXECUTE FUNCTION bump_named_badge_version('shared');
--> statement-breakpoint
CREATE TRIGGER reports_badge_version AFTER INSERT OR UPDATE OF resolved_at OR DELETE ON reports
	FOR EACH STATEMENT EXECUTE FUNCTION bump_named_badge_version('reports');
--> statement-breakpoint
CREATE TRIGGER users_role_badge_version AFTER UPDATE OF role ON users
	FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role) EXECUTE FUNCTION bump_account_badge_version('id');
--> statement-breakpoint
CREATE TRIGGER comment_mentions_badge_version AFTER INSERT OR UPDATE OR DELETE ON comment_mentions
	FOR EACH ROW EXECUTE FUNCTION bump_account_badge_version('mentioned_user_id');
--> statement-breakpoint
CREATE FUNCTION bump_comment_badge_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	PERFORM bump_badge_versions(ARRAY(SELECT mentioned_user_id FROM comment_mentions WHERE comment_id = NEW.id AND seen_at IS NULL));
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER comments_badge_version AFTER UPDATE OF body ON comments
	FOR EACH ROW WHEN (OLD.body IS DISTINCT FROM NEW.body) EXECUTE FUNCTION bump_comment_badge_versions();
--> statement-breakpoint
CREATE TRIGGER room_mentions_badge_version AFTER INSERT OR UPDATE OR DELETE ON room_mentions
	FOR EACH ROW EXECUTE FUNCTION bump_account_badge_version('user_id');
