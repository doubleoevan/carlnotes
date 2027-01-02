SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- Custom SQL migration file, put your code below! --
-- Renew each affected account once and keep the existing sorted upsert for lock order.
CREATE FUNCTION bump_room_mentions_badges() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		PERFORM bump_badge_versions(ARRAY(
			SELECT user_id FROM prior_rows UNION SELECT user_id FROM changed_rows
		));
	ELSE
		PERFORM bump_badge_versions(ARRAY(SELECT DISTINCT user_id FROM changed_rows));
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION bump_comment_mentions_badges() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		PERFORM bump_badge_versions(ARRAY(
			SELECT mentioned_user_id FROM prior_rows UNION SELECT mentioned_user_id FROM changed_rows
		));
	ELSE
		PERFORM bump_badge_versions(ARRAY(SELECT DISTINCT mentioned_user_id FROM changed_rows));
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION bump_team_members_badges() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		PERFORM bump_badge_versions(ARRAY(
			SELECT DISTINCT user_id FROM (
				(SELECT user_id, team_id, is_active FROM prior_rows EXCEPT SELECT user_id, team_id, is_active FROM changed_rows)
				UNION ALL
				(SELECT user_id, team_id, is_active FROM changed_rows EXCEPT SELECT user_id, team_id, is_active FROM prior_rows)
			) AS changed_access
		));
	ELSE
		PERFORM bump_badge_versions(ARRAY(SELECT DISTINCT user_id FROM changed_rows));
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE FUNCTION bump_subscriptions_badges() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		PERFORM bump_badge_versions(ARRAY(
			SELECT DISTINCT subscriber_user_id FROM (
				(SELECT subscriber_user_id, topic_id FROM prior_rows EXCEPT SELECT subscriber_user_id, topic_id FROM changed_rows)
				UNION ALL
				(SELECT subscriber_user_id, topic_id FROM changed_rows EXCEPT SELECT subscriber_user_id, topic_id FROM prior_rows)
			) AS changed_access
		));
	ELSE
		PERFORM bump_badge_versions(ARRAY(SELECT DISTINCT subscriber_user_id FROM changed_rows));
	END IF;
	RETURN NULL;
END
$$;
--> statement-breakpoint
DROP TRIGGER room_mentions_badge_version ON room_mentions;
--> statement-breakpoint
CREATE TRIGGER room_mentions_badge_insert AFTER INSERT ON room_mentions
	REFERENCING NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_room_mentions_badges();
--> statement-breakpoint
CREATE TRIGGER room_mentions_badge_update AFTER UPDATE ON room_mentions
	REFERENCING OLD TABLE AS prior_rows NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_room_mentions_badges();
--> statement-breakpoint
CREATE TRIGGER room_mentions_badge_delete AFTER DELETE ON room_mentions
	REFERENCING OLD TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_room_mentions_badges();
--> statement-breakpoint
DROP TRIGGER comment_mentions_badge_version ON comment_mentions;
--> statement-breakpoint
CREATE TRIGGER comment_mentions_badge_insert AFTER INSERT ON comment_mentions
	REFERENCING NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_comment_mentions_badges();
--> statement-breakpoint
CREATE TRIGGER comment_mentions_badge_update AFTER UPDATE ON comment_mentions
	REFERENCING OLD TABLE AS prior_rows NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_comment_mentions_badges();
--> statement-breakpoint
CREATE TRIGGER comment_mentions_badge_delete AFTER DELETE ON comment_mentions
	REFERENCING OLD TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_comment_mentions_badges();
--> statement-breakpoint
DROP TRIGGER team_members_badge_version ON team_members;
--> statement-breakpoint
CREATE TRIGGER team_members_badge_insert AFTER INSERT ON team_members
	REFERENCING NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_team_members_badges();
--> statement-breakpoint
CREATE TRIGGER team_members_badge_update AFTER UPDATE ON team_members
	REFERENCING OLD TABLE AS prior_rows NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_team_members_badges();
--> statement-breakpoint
CREATE TRIGGER team_members_badge_delete AFTER DELETE ON team_members
	REFERENCING OLD TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_team_members_badges();
--> statement-breakpoint
DROP TRIGGER subscriptions_badge_version ON subscriptions;
--> statement-breakpoint
CREATE TRIGGER subscriptions_badge_insert AFTER INSERT ON subscriptions
	REFERENCING NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_subscriptions_badges();
--> statement-breakpoint
CREATE TRIGGER subscriptions_badge_update AFTER UPDATE ON subscriptions
	REFERENCING OLD TABLE AS prior_rows NEW TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_subscriptions_badges();
--> statement-breakpoint
CREATE TRIGGER subscriptions_badge_delete AFTER DELETE ON subscriptions
	REFERENCING OLD TABLE AS changed_rows
	FOR EACH STATEMENT EXECUTE FUNCTION bump_subscriptions_badges();
