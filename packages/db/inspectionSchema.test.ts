// tests that pin the shape of the inspection tables, the Fix Prompt model recommendations, and the migration that
// creates them
import { expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { getTableColumns } from "drizzle-orm"
import { fixPromptModelRecommendations } from "./schema/fixPrompts"
import { inspectionRepositories } from "./schema/inspectionRepositories"
import { inspectionFindingEvents, inspectionFindings, inspections } from "./schema/inspections"
import { podcastEpisodeChapters, podcastEpisodes } from "./schema/podcast"
import { topics } from "./schema/topics"
import { allMigrationsSql, migrationsDirectory } from "./schemaTestFixtures"

// the migration that creates the inspection tables
const inspectionMigrationSql = readFileSync(
	join(
		migrationsDirectory,
		readdirSync(migrationsDirectory).find((file) => file.endsWith(".sql") && file.startsWith("0199_")) ?? "",
	),
	"utf8",
)

test("every inspection kind column is the one pg enum", () => {
	// the four tables that store an inspection kind
	const inspectionKindColumns = [
		topics.inspectionKind,
		inspectionRepositories.inspectionKind,
		inspections.inspectionKind,
		fixPromptModelRecommendations.inspectionKind,
	]
	for (const column of inspectionKindColumns) {
		expect(column.getSQLType()).toBe("inspection_kind")
	}
	expect(inspectionMigrationSql).toContain(`CREATE TYPE "public"."inspection_kind" AS ENUM('performance')`)
	expect(topics.inspectionKind.notNull).toBe(false)
})

test("a finding's fix effort and a model line's fix effort are the one pg enum, and a line names large unless set", () => {
	// a finding that no report judged holds none
	expect(inspectionFindings.fixEffort.getSQLType()).toBe("inspection_fix_effort")
	expect(inspectionFindings.fixEffort.notNull).toBe(false)

	// a model line always names one, large by default
	expect(fixPromptModelRecommendations.fixEffort.getSQLType()).toBe("inspection_fix_effort")
	expect(fixPromptModelRecommendations.fixEffort.notNull).toBe(true)
	expect(fixPromptModelRecommendations.fixEffort.default).toBe("large")
})

test("a second running Inspection for one Topic is rejected", () => {
	expect(allMigrationsSql()).toContain(
		`CREATE UNIQUE INDEX "inspections_topic_running_unique" ON "inspections" USING btree ("topic_id") WHERE "inspections"."status" = 'running'`,
	)
})

test("an owner has one inspection Topic for each repository and inspection kind", () => {
	expect(allMigrationsSql()).toContain(
		`CREATE UNIQUE INDEX "topic_repositories_owner_repository_kind_unique" ON "topic_repositories" USING btree ("owner_id","github_repository_id","inspection_kind")`,
	)
	expect(allMigrationsSql()).toContain(
		`CREATE UNIQUE INDEX "inspection_findings_topic_fingerprint_unique" ON "inspection_findings" USING btree ("topic_id","fingerprint")`,
	)
})

test("a deleted Topic keeps its Inspections and deletes the rest", () => {
	// kept with the Topic cleared
	expect(allMigrationsSql()).toMatch(/inspections_topic_id_topics_id_fk.*ON DELETE set null/)

	// deleted with the Topic
	expect(allMigrationsSql()).toMatch(/topic_repositories_topic_id_topics_id_fk.*ON DELETE cascade/)
	expect(allMigrationsSql()).toMatch(/inspection_findings_topic_id_topics_id_fk.*ON DELETE cascade/)
	expect(allMigrationsSql()).toMatch(/inspection_finding_events_inspection_finding_id.*ON DELETE cascade/)
})

test("rows that bill a user go with the account, and a reference to a user who only acted is cleared", () => {
	// the billed rows
	expect(allMigrationsSql()).toMatch(/inspections_owner_id_users_id_fk.*ON DELETE cascade/)

	// the users who acted
	const actorReferences = [
		"inspections_started_by_user_id_users_id_fk",
		"inspection_finding_events_user_id_users_id_fk",
		"fix_prompt_model_recommendations_updated_by_user_id_users_id_fk",
	]
	for (const reference of actorReferences) {
		expect(allMigrationsSql()).toMatch(new RegExp(`${reference}.*ON DELETE set null`))
	}
	expect(inspections.startedByUserId.notNull).toBe(false)
	expect(inspectionFindingEvents.userId.notNull).toBe(false)
})

test("a podcast episode names its kind and at most one Inspection", () => {
	expect(podcastEpisodes.kind.notNull).toBe(true)
	expect(podcastEpisodes.inspectionId.notNull).toBe(false)
	expect(podcastEpisodes.inspectionVisuals.notNull).toBe(false)
	expect(podcastEpisodeChapters.inspectionFindingId.notNull).toBe(false)

	// the migrations add the unique index, the check, and the kind with its default
	expect(allMigrationsSql()).toContain(`CREATE UNIQUE INDEX "episodes_inspection_unique"`)
	expect(allMigrationsSql()).toContain(`"episodes_kind_reference" CHECK`)
	expect(allMigrationsSql()).toContain(`ADD COLUMN "kind" "episode_kind" DEFAULT 'scan' NOT NULL`)
})

test("no column tracks a snapshot", () => {
	const columnNames = [inspections, inspectionRepositories, inspectionFindings].flatMap((table) =>
		Object.values(getTableColumns(table)).map((column) => column.name),
	)
	expect(columnNames.filter((name) => name.includes("snapshot"))).toEqual([])
})

test("the migration rewrites no existing row and seeds the three recommendations", () => {
	// no update or delete of a row
	expect(inspectionMigrationSql).not.toMatch(/^\s*UPDATE\s/m)
	expect(inspectionMigrationSql).not.toMatch(/^\s*DELETE FROM\s/m)

	// the three seed rows in order
	expect(inspectionMigrationSql).toContain(`'performance', 'default', 0, 'Claude Code', 'Fable 5.2', 'high', NULL`)
	expect(inspectionMigrationSql).toContain(`'performance', 'default', 1, 'Codex', 'GPT-6 Astra', 'extra high', NULL`)
	expect(inspectionMigrationSql).toContain(
		`'performance', 'default', 2, 'Claude Code', 'Opus 5.5', 'extra high', 'without Fable access'`,
	)
})

test("the effort columns precede the six additional defaults and the model adjustments", () => {
	// Both tables need the enum before the recommendation seed can run.
	const sql = allMigrationsSql()
	const seedPosition = sql.indexOf("('small', 0, 'Claude Code'")
	expect(seedPosition).toBeGreaterThan(0)
	const beforeSeed = sql.slice(0, seedPosition)
	for (const table of ["inspection_findings", "fix_prompt_model_recommendations"]) {
		expect(beforeSeed).toContain(`ALTER TABLE "${table}" ADD COLUMN "fix_effort"`)
	}

	// The seed supplies three positions per effort before the smaller models replace those defaults.
	const modelChanges = sql.slice(seedPosition)
	for (const effort of ["small", "medium"]) {
		for (const position of [0, 1, 2]) {
			expect(modelChanges).toContain(`('${effort}', ${position},`)
		}
	}
	expect(modelChanges).toContain("GPT-6.2 Astra")
})

test("the reasoning effort migration targets only unchanged Performance defaults", () => {
	// check the one-time adjustment separately from the historical seed rows
	const sql = allMigrationsSql().split("Only change untouched Performance recommendations").at(-1) ?? ""
	expect(sql).toContain('"updated_by_user_id" IS NULL')
	expect(sql).toContain(`"inspection_kind" = 'performance'`)
	expect(sql).toContain(`"case_name" = 'default'`)
	// check effort mapping and fallback conditions
	expect(sql).toContain(`WHEN "fix_effort" = 'small' THEN 'low' ELSE 'high' END`)
	expect(sql).toContain(`"fix_effort" = 'large' AND "effort_name" = 'extra high'`)
	expect(sql).toContain(`"note" = 'without Fable access'`)
	expect(sql).not.toContain(`"fix_effort" = 'medium'`)
})
