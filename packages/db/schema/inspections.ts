// the Health Code Inspection tables: each inspection Topic's Topic Repository, its Inspections, its Inspection
// Findings with each reader's thumbs on them, its field notes with each rater's thumbs on them, and the Inspection
// Finding Events. no table tracks a snapshot or a read of one

import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import {
	type InspectionFailureReason,
	type InspectionFindingCounts,
	type InspectionFindingUsage,
	inspectionDismissalReasons,
	inspectionFindingEventKinds,
	inspectionFindingImpacts,
	inspectionFindingSeverities,
	inspectionFindingStatuses,
	inspectionFindingTypes,
	inspectionPauseReasons,
	inspectionStages,
	inspectionStatuses,
	inspectionSubjects,
	inspectionTriggers,
} from "@carlnotes/contracts/inspections"
import { sql } from "drizzle-orm"
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	numeric,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core"
import {
	encryptedText,
	inspectionFixEffort,
	inspectionKind,
	primaryId,
	rating,
	timestamps,
	toCiphertextCheckSql,
	weekOfMonth,
} from "./columns"
import { topics } from "./topics"
import { users } from "./users"

/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionStatus = pgEnum("inspection_status", inspectionStatuses)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionTrigger = pgEnum("inspection_trigger", inspectionTriggers)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionStage = pgEnum("inspection_stage", inspectionStages)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionPauseReason = pgEnum("inspection_pause_reason", inspectionPauseReasons)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingStatus = pgEnum("inspection_finding_status", inspectionFindingStatuses)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingImpact = pgEnum("inspection_finding_impact", inspectionFindingImpacts)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingSeverity = pgEnum("inspection_finding_severity", inspectionFindingSeverities)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionDismissalReason = pgEnum("inspection_dismissal_reason", inspectionDismissalReasons)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingEventKind = pgEnum("inspection_finding_event_kind", inspectionFindingEventKinds)

// the repository of one inspection Topic, keyed by the Topic
export const topicRepositories = pgTable(
	"topic_repositories",
	{
		topicId: text("topic_id")
			.primaryKey()
			.references(() => topics.id, { onDelete: "cascade" }),
		// a copy of the Topic's owner and inspection kind, for the unique index below
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		inspectionKind: inspectionKind("inspection_kind").notNull(),
		// GitHub's repository id, which a rename or a transfer keeps, and the rest as last read
		githubRepositoryId: bigint("github_repository_id", { mode: "number" }).notNull(),
		githubOwner: text("github_owner").notNull(),
		githubName: text("github_name").notNull(),
		defaultBranch: text("default_branch").notNull(),
		repositoryVisibility: text("repository_visibility").notNull(),
		// the picked repository modules, sorted, with "." for the root files. null means the whole repository
		modulePaths: text("module_paths").array(),
		// the measured size of the module paths, or of the whole repository, written at the create and at each pin
		inspectableBytes: bigint("inspectable_bytes", { mode: "number" }).notNull(),
		// how many repository modules the repository has, written at the create, at a pick's save, and at each pin.
		// null for a row from before the count
		moduleCount: integer("module_count"),
		// which of a UTC month's scheduled weekdays a monthly scheduled Inspection starts on
		scheduledWeekOfMonth: weekOfMonth("scheduled_week_of_month").notNull().default("first"),
		// the last succeeded Inspection's commit, and when the sweep last read the default branch and started nothing
		inspectedCommitSha: text("inspected_commit_sha"),
		commitCheckedAt: timestamp("commit_checked_at", { withTimezone: true }),
		// when the owner was last told that a scheduled Inspection was skipped for budget
		budgetNoticeSentAt: timestamp("budget_notice_sent_at", { withTimezone: true }),
		// when and why the Topic Repository was paused, both null if it is not
		pausedAt: timestamp("paused_at", { withTimezone: true }),
		pauseReason: inspectionPauseReason("pause_reason"),
		...timestamps(),
	},
	// one inspection Topic for each owner, repository, and inspection kind, and a pause that holds both of its columns
	(table) => [
		uniqueIndex("topic_repositories_owner_repository_kind_unique").on(
			table.ownerId,
			table.githubRepositoryId,
			table.inspectionKind,
		),
		check("topic_repositories_pause_complete", sql`(${table.pausedAt} is null) = (${table.pauseReason} is null)`),
	],
)

// one Inspection: one execution of an inspection kind at one commit
export const inspections = pgTable(
	"inspections",
	{
		id: primaryId(),
		// the Topic, cleared instead of being cascaded so that a deleted Topic's Inspections keep their spend history
		topicId: text("topic_id").references(() => topics.id, { onDelete: "set null" }),
		inspectionKind: inspectionKind("inspection_kind").notNull(),
		trigger: inspectionTrigger("trigger").notNull(),
		// running until it succeeds or fails, with the failure reason, and the stage it reached apart from the status
		status: inspectionStatus("status").notNull().default("running"),
		failureReason: text("failure_reason").$type<InspectionFailureReason>(),
		stage: inspectionStage("stage").notNull().default("pinning"),
		// the pinned commit, null until the pin stores it, the first line of its message, encrypted and null if the pin
		// could not read it, and the size that pin measured
		commitSha: text("commit_sha"),
		commitSubject: encryptedText("commit_subject"),
		inspectableBytes: bigint("inspectable_bytes", { mode: "number" }),
		// what it read and the repository as read then, which a later change to the Topic Repository leaves alone
		modulePaths: text("module_paths").array(),
		repositoryVisibility: text("repository_visibility").notNull(),
		githubOwner: text("github_owner").notNull(),
		// who the Inspection bills, and who started it, null for the sweep or a closed account
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		startedByUserId: text("started_by_user_id").references(() => users.id, { onDelete: "set null" }),
		// when it started, when the comparison wrote its Inspection Findings with their counts, and when the reaper
		// started it again
		startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
		findingsWrittenAt: timestamp("findings_written_at", { withTimezone: true }),
		findingCounts: jsonb("finding_counts").$type<InspectionFindingCounts>(),
		restartedAt: timestamp("restarted_at", { withTimezone: true }),
		// what its model calls cost in dollars, whether its finding pass stopped at its Budget, and what the pass used
		cost: numeric("cost", { precision: 12, scale: 6 }).notNull().default("0"),
		isPassStoppedAtBudget: boolean("is_pass_stopped_at_budget").notNull().default(false),
		findingUsage: jsonb("finding_usage").$type<InspectionFindingUsage>(),
		// how many lines its snapshot held, and the report card the comparison stored from them, null before the comparison
		// or if the grade failed
		inspectedLineCount: integer("inspected_line_count"),
		reportCard: jsonb("report_card").$type<StoredInspectionReportCard>(),
		...timestamps(),
	},
	// one Inspection under way for each Topic, the Topic's Inspections newest first, the owner's spend by time, and the
	// commit subject's ciphertext
	(table) => [
		uniqueIndex("inspections_topic_running_unique").on(table.topicId).where(sql`${table.status} = 'running'`),
		index("inspections_topic_started_idx").on(table.topicId, table.startedAt),
		index("inspections_owner_started_idx").on(table.ownerId, table.startedAt),
		// the few Inspections under way, which the reaper reads by when each began
		index("inspections_running_started_idx").on(table.startedAt).where(sql`${table.status} = 'running'`),
		check("inspections_ciphertext", toCiphertextCheckSql(table.commitSubject)),
	],
)

// one Inspection Finding of a Topic, identified across Inspections by its fingerprint
export const inspectionFindings = pgTable(
	"inspection_findings",
	{
		id: primaryId(),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		fingerprint: text("fingerprint").notNull(),
		// what the finding names, at the commit that last saw it, its repository's text encrypted
		findingType: text("finding_type", { enum: inspectionFindingTypes }).notNull(),
		filePath: encryptedText("file_path").notNull(),
		symbolName: encryptedText("symbol_name").notNull(),
		startLine: integer("start_line").notNull(),
		endLine: integer("end_line").notNull(),
		focusLine: integer("focus_line").notNull(),
		mechanism: encryptedText("mechanism").notNull(),
		fix: encryptedText("fix").notNull(),
		fixSketch: encryptedText("fix_sketch"),
		impact: inspectionFindingImpact("impact").notNull(),
		// how much work its fix takes, null for a finding that no report has judged yet
		fixEffort: inspectionFixEffort("fix_effort"),
		// its impact times how often its code runs, whether that code is on a request path or in a scheduled job, and the
		// subject its report named, null for one from before the subjects, which reads as its finding type's
		severity: inspectionFindingSeverity("severity").notNull().default("medium"),
		isOnHotPath: boolean("is_on_hot_path").notNull().default(false),
		subject: text("subject", { enum: inspectionSubjects }),
		// a few plain words that say what goes wrong, encrypted, and null until a model writes them after an Inspection's
		// comparison. the write checks the length that the ciphertext hides
		title: encryptedText("title"),
		// its place in Carl's ranking of the Topic's open and reopened findings by severity, 1 for the most severe, which
		// each Inspection writes for its top findings and clears for the rest. null for a finding outside the ranking
		severityRank: integer("severity_rank"),
		// its status, a dismissal's reason, and the encrypted note that a reopening wrote
		status: inspectionFindingStatus("status").notNull().default("open"),
		issueDismissalReason: inspectionDismissalReason("dismissal_reason"),
		note: encryptedText("note"),
		// the Inspection that first reported it, and the Inspection and commit that last saw it
		firstInspectionId: text("first_inspection_id").references(() => inspections.id, { onDelete: "set null" }),
		lastSeenInspectionId: text("last_seen_inspection_id").references(() => inspections.id, {
			onDelete: "set null",
		}),
		lastSeenCommitSha: text("last_seen_commit_sha").notNull(),
		lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
		// a hash of the symbol's lines as last seen, and whether the latest Inspection's snapshot left its file out
		symbolLinesHash: text("symbol_lines_hash").notNull(),
		isNotInspected: boolean("is_not_inspected").notNull().default(false),
		...timestamps(),
	},
	// one row for each Topic and fingerprint, the Topic's findings in the read's order, and only ciphertext in the
	// encrypted columns
	(table) => [
		uniqueIndex("inspection_findings_topic_fingerprint_unique").on(table.topicId, table.fingerprint),
		index("inspection_findings_topic_status_idx").on(table.topicId, table.status),
		index("inspection_findings_first_inspection_idx").on(table.firstInspectionId),
		index("inspection_findings_last_seen_inspection_idx").on(table.lastSeenInspectionId),
		check(
			"inspection_findings_focus_line_in_range",
			sql`${table.startLine} <= ${table.focusLine} and ${table.focusLine} <= ${table.endLine}`,
		),
		check("inspection_findings_severity_rank_positive", sql`${table.severityRank} >= 1`),
		check(
			"inspection_findings_ciphertext",
			toCiphertextCheckSql(
				table.filePath,
				table.symbolName,
				table.mechanism,
				table.fix,
				table.fixSketch,
				table.title,
				table.note,
			),
		),
	],
)

// one reader's thumbs on one Inspection Finding, with the words they wrote for Carl beside them. nothing reads them into
// the finder yet
export const inspectionFindingRatings = pgTable(
	"inspection_finding_ratings",
	{
		inspectionFindingId: text("inspection_finding_id")
			.notNull()
			.references(() => inspectionFindings.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		rating: rating("rating").notNull(),
		note: encryptedText("note"),
		...timestamps(),
	},
	// one rating for each reader and finding, a reader's ratings for an account's delete, and the note's ciphertext
	(table) => [
		primaryKey({ columns: [table.inspectionFindingId, table.userId] }),
		index("inspection_finding_ratings_user_idx").on(table.userId),
		check("inspection_finding_ratings_ciphertext", toCiphertextCheckSql(table.note)),
	],
)

// a field note's status: active while the next Inspection reads it, outdated once an Inspection says it no longer
// holds, and rejected once a rater gives it a thumbs-down with no note
const inspectionFieldNoteStatuses = ["active", "outdated", "rejected"] as const

// one field note of an inspection Topic: a durable fact about how its codebase is built or what its owners decided,
// which Carl writes after an Inspection and reads on the next one
export const inspectionFieldNotes = pgTable(
	"inspection_field_notes",
	{
		id: primaryId(),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		// the note's text, encrypted. the write checks the length that the ciphertext hides
		text: encryptedText("text").notNull(),
		status: text("status", { enum: inspectionFieldNoteStatuses }).notNull().default("active"),
		// the Inspection that wrote it, and the Inspection that last kept it active
		firstInspectionId: text("first_inspection_id").references(() => inspections.id, { onDelete: "set null" }),
		lastSeenInspectionId: text("last_seen_inspection_id").references(() => inspections.id, {
			onDelete: "set null",
		}),
		...timestamps(),
	},
	// the Topic's notes by status, the Inspection references a delete clears, and the text's ciphertext
	(table) => [
		index("inspection_field_notes_topic_status_idx").on(table.topicId, table.status),
		index("inspection_field_notes_first_inspection_idx").on(table.firstInspectionId),
		index("inspection_field_notes_last_seen_inspection_idx").on(table.lastSeenInspectionId),
		check("inspection_field_notes_ciphertext", toCiphertextCheckSql(table.text)),
	],
)

// one rater's thumb on a field note with the note they gave, as a Topic's raters rate its topic memories
export const inspectionFieldNoteFeedback = pgTable(
	"inspection_field_note_feedback",
	{
		fieldNoteId: text("field_note_id")
			.notNull()
			.references(() => inspectionFieldNotes.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		// the thumb and its encrypted note. the route checks the length that the ciphertext hides
		rating: rating("rating").notNull(),
		note: encryptedText("note"),
		...timestamps(),
	},
	// one thumb for each rater and field note, a rater's thumbs for an account's delete, and the note's ciphertext
	(table) => [
		primaryKey({ columns: [table.fieldNoteId, table.userId] }),
		index("inspection_field_note_feedback_user_idx").on(table.userId),
		check("inspection_field_note_feedback_ciphertext", toCiphertextCheckSql(table.note)),
	],
)

// one change to an Inspection Finding. rows are never updated
export const inspectionFindingEvents = pgTable(
	"inspection_finding_events",
	{
		id: primaryId(),
		inspectionFindingId: text("inspection_finding_id")
			.notNull()
			.references(() => inspectionFindings.id, { onDelete: "cascade" }),
		kind: inspectionFindingEventKind("kind").notNull(),
		// the user or the Inspection that caused it, either cleared once its row is gone
		userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
		inspectionId: text("inspection_id").references(() => inspections.id, { onDelete: "set null" }),
		// the commit it happened at, and a dismissal's or a reopening's reason, encrypted
		commitSha: text("commit_sha").notNull(),
		reason: encryptedText("reason"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	// a finding's events in order, the user and Inspection references a delete clears, and the reason's ciphertext
	(table) => [
		index("inspection_finding_events_finding_created_idx").on(table.inspectionFindingId, table.createdAt),
		index("inspection_finding_events_user_idx").on(table.userId),
		index("inspection_finding_events_inspection_idx").on(table.inspectionId),
		check("inspection_finding_events_ciphertext", toCiphertextCheckSql(table.reason)),
	],
)
