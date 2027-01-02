SET LOCAL lock_timeout = '3s';--> statement-breakpoint
-- the previous release still selects resources.engagement, findings.viewer_count and package_skills.next_release_check,
-- so a later release drops all three
CREATE TYPE "public"."skill_language" AS ENUM('typescript', 'vue', 'svelte', 'python', 'go', 'rust', 'java', 'kotlin', 'csharp', 'php', 'ruby', 'swift');--> statement-breakpoint
CREATE TYPE "public"."topic_kind" AS ENUM('topic', 'inspection', 'skill', 'releases');--> statement-breakpoint
ALTER TYPE "public"."source_kind" ADD VALUE 'package_registries' BEFORE 'ai_agent';--> statement-breakpoint
ALTER TABLE "findings" ADD COLUMN "package_key" text, ADD COLUMN "package_version" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "skill_language" "skill_language";--> statement-breakpoint
ALTER TABLE "topics" ADD COLUMN "topic_kind" "topic_kind" DEFAULT 'topic' NOT NULL, ADD COLUMN "explainer_topic_post_id" text;--> statement-breakpoint
-- give every existing Topic its kind. the checks below refuse a row that has both details
UPDATE "topics" SET "topic_kind" = CASE WHEN "inspection_kind" IS NOT NULL THEN 'inspection'::"topic_kind" ELSE 'skill'::"topic_kind" END
WHERE "inspection_kind" IS NOT NULL OR "package_skill" IS NOT NULL;--> statement-breakpoint
-- name the language of each Skills Team once. no code reads a Team's name for it
UPDATE "teams" SET "skill_language" = "skill_teams"."language"::"skill_language"
FROM (VALUES
	('typescript skills', 'typescript'), ('vue skills', 'vue'), ('svelte skills', 'svelte'), ('python skills', 'python'),
	('go skills', 'go'), ('rust skills', 'rust'), ('java skills', 'java'), ('kotlin skills', 'kotlin'),
	('c# skills', 'csharp'), ('php skills', 'php'), ('ruby skills', 'ruby'), ('swift skills', 'swift')
) AS "skill_teams"("name", "language")
WHERE lower("teams"."name") = "skill_teams"."name";--> statement-breakpoint
-- the previous release writes Topics without a kind while a deploy replaces it. give those rows the kind of their
-- detail. a later release drops the function and its trigger
CREATE FUNCTION fill_topic_kind() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF (TG_OP = 'INSERT' AND NEW.topic_kind = 'topic')
		OR (TG_OP = 'UPDATE' AND NEW.topic_kind = OLD.topic_kind AND NEW.topic_kind <> 'releases'
			AND (NEW.inspection_kind, NEW.package_skill) IS DISTINCT FROM (OLD.inspection_kind, OLD.package_skill)) THEN
		NEW.topic_kind := CASE
			WHEN NEW.inspection_kind IS NOT NULL THEN 'inspection'
			WHEN NEW.package_skill IS NOT NULL THEN 'skill'
			ELSE 'topic'
		END;
	END IF;
	RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER topics_fill_topic_kind BEFORE INSERT OR UPDATE OF inspection_kind, package_skill ON topics
FOR EACH ROW EXECUTE FUNCTION fill_topic_kind();--> statement-breakpoint
-- these two indexes are plain statements, because nobody can build an index by hand on a column that this file adds
CREATE UNIQUE INDEX "topics_one_releases_topic" ON "topics" USING btree ("topic_kind") WHERE "topics"."topic_kind" = 'releases';--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_skill_language_unique" UNIQUE("skill_language");--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_inspection_kind_matches" CHECK (("topics"."topic_kind" = 'inspection') = ("topics"."inspection_kind" is not null));--> statement-breakpoint
ALTER TABLE "topics" ADD CONSTRAINT "topics_skill_package_matches" CHECK (("topics"."topic_kind" = 'skill') = ("topics"."package_skill" is not null));
