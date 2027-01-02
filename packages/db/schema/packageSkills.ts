import type { SkillEntry, SkillEvidence } from "@carlnotes/contracts/packageSkills"
import { sql } from "drizzle-orm"
import {
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core"
import { primaryId, timestamps } from "./columns"
import { topics } from "./topics"

// Keep one version for all public entries used by Inspection quotes.
export const skillCatalogVersion = pgTable(
	"skill_catalog_version",
	{
		singleton: boolean("singleton").primaryKey().default(true),
		version: text("version").notNull(),
	},
	(table) => [check("skill_catalog_singleton", sql`${table.singleton}`)],
)

// Preserve the package identity and cleanup work when a Topic disappears.
export const packageSkills = pgTable("package_skills", {
	// Encode the registry with skillPackageKey, retaining legacy npm identifiers.
	name: text("name").primaryKey(),
	slug: text("slug").notNull().unique(),
	topicId: text("topic_id")
		.unique()
		.references(() => topics.id, { onDelete: "set null" }),
	generation: integer("generation").notNull().default(1),
	// Associate coverage with the exact assignment that produced it.
	coverageGeneration: integer("coverage_generation"),
	coverageTopicId: text("coverage_topic_id"),
	coverageCounts: jsonb("coverage_counts").$type<Record<string, number>>(),
	...timestamps(),
})

// Keep the last published revision while its successor awaits proof.
export const skillEntries = pgTable(
	"skill_entries",
	{
		id: primaryId(),
		name: text("name")
			.notNull()
			.references(() => packageSkills.name),
		api: text("api").notNull(),
		desired: text("desired"),
		published: text("published"),
		replaces: text("replaces"),
		retiredAt: timestamp("retired_at", { withTimezone: true }),
		...timestamps(),
	},
	(table) => [uniqueIndex("skill_entry_api").on(table.name, table.api)],
)

// Keep check receipts with the exact bytes observed on GitHub.
export const skillEntryRevisions = pgTable(
	"skill_entry_revisions",
	{
		digest: text("digest").primaryKey(),
		entryId: text("entry_id")
			.notNull()
			.references(() => skillEntries.id),
		entry: jsonb("entry").$type<SkillEntry>().notNull(),
		evidence: text("evidence").notNull(),
		failure: text("failure"),
		proof: jsonb("proof").$type<{ head: string; run: number; versions: string[] }>(),
		commit: text("commit"),
		...timestamps(),
	},
	(table) => [index("skill_entry_history").on(table.entryId)],
)

// Preserve versioned guide receipts when a Topic is removed. Deduplicate live work per Scan.
export const skillExtractions = pgTable(
	"skill_extractions",
	{
		id: text("id").primaryKey(),
		name: text("name")
			.notNull()
			.references(() => packageSkills.name),
		topicId: text("topic_id").references(() => topics.id, { onDelete: "set null" }),
		generation: integer("generation").notNull(),
		scanId: text("scan_id").unique(),
		budget: doublePrecision("budget").notNull(),
		spent: doublePrecision("spent").notNull().default(0),
		cursor: integer("cursor").notNull().default(0),
		gaps: jsonb("gaps").$type<string[]>().default([]).notNull(),
		doneAt: timestamp("done_at", { withTimezone: true }),
		...timestamps(),
	},
	(table) => [
		index("skill_extraction_pending").on(table.doneAt, table.updatedAt),
		index("skill_extraction_assignment").on(table.name, table.topicId, table.generation),
	],
)

// Keep unresolved holds through worker restarts.
export const skillExtractionCalls = pgTable(
	"skill_extraction_calls",
	{
		id: text("id").primaryKey(),
		extractionId: text("extraction_id")
			.notNull()
			.references(() => skillExtractions.id, { onDelete: "cascade" }),
		source: jsonb("source").$type<SkillEvidence>(),
		incomplete: boolean("incomplete").default(false).notNull(),
		hold: doublePrecision("hold").notNull(),
		cost: doublePrecision("cost"),
		...timestamps(),
	},
	(table) => [index("skill_extraction_holds").on(table.extractionId)],
)

// Store a single reconciliation cursor per package.
export const skillPublications = pgTable(
	"skill_publications",
	{
		name: text("name")
			.primaryKey()
			.references(() => packageSkills.name),
		repositoryId: integer("repository_id"),
		pullRequest: integer("pull_request"),
		head: text("head"),
		base: text("base"),
		confirmed: text("confirmed"),
		blocker: text("blocker"),
		nextRun: timestamp("next_run", { withTimezone: true }).defaultNow().notNull(),
		...timestamps(),
	},
	(table) => [index("skill_publications_due").on(table.nextRun)],
)

// Track a pending line independently from its changing entry digest.
export const skillCoverageLines = pgTable(
	"skill_coverage_lines",
	{
		id: primaryId(),
		extractionId: text("extraction_id")
			.notNull()
			.references(() => skillExtractions.id, { onDelete: "cascade" }),
		sourceId: text("source_id")
			.notNull()
			.references(() => skillExtractionCalls.id, { onDelete: "cascade" }),
		line: text("line").notNull(),
		proposal: jsonb("proposal").$type<unknown>(),
		digest: text("digest"),
		state: text("state")
			.$type<
				"validation" | "checking" | "repair" | "gap" | "proved" | "disproved" | "refused" | "notTestable" | "superseded"
			>()
			.notNull(),
		reason: text("reason"),
		observations:
			jsonb("observations").$type<{ version: string; bad: string; good: string | null; passed: boolean }[]>(),
		validationUsed: boolean("validation_used").default(false).notNull(),
		checkUsed: boolean("check_used").default(false).notNull(),
		...timestamps(),
	},
	(table) => [
		index("skill_coverage_extraction").on(table.extractionId, table.state),
		index("skill_coverage_digest").on(table.digest),
		index("skill_coverage_repair").on(table.state, table.updatedAt),
	],
)
