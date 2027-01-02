import { inspectionModels } from "@carlnotes/contracts/enums"
import {
	type InspectionFindingCounts,
	type InspectionFindingUsage,
	inspectionDismissalReasons,
	inspectionFindingEventKinds,
	inspectionFindingImpacts,
	inspectionFindingSeverities,
	inspectionFindingStatuses,
} from "@carlnotes/contracts/inspectionFindings"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import type { InspectionProvider, InspectionProviderPause } from "@carlnotes/contracts/inspectionProviders"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import {
	type InspectionFailureReason,
	type InspectionGap,
	type InspectionSubject,
	inspectionFindingTypes,
	inspectionStages,
	inspectionStatuses,
	inspectionSubjects,
	inspectionTriggers,
} from "@carlnotes/contracts/inspections"
import type { SecurityProof } from "@carlnotes/contracts/securityProof"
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
	encryptedJson,
	encryptedPackageChanges,
	encryptedReadEvidence,
	encryptedText,
	inspectionFixEffort,
	inspectionKind,
	primaryId,
	rating,
	timestamps,
	toCiphertextCheckSql,
	toJsonCiphertextCheckSql,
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
export const inspectionFindingStatus = pgEnum("inspection_finding_status", inspectionFindingStatuses)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingImpact = pgEnum("inspection_finding_impact", inspectionFindingImpacts)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingSeverity = pgEnum("inspection_finding_severity", inspectionFindingSeverities)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionDismissalReason = pgEnum("inspection_dismissal_reason", inspectionDismissalReasons)
/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionFindingEventKind = pgEnum("inspection_finding_event_kind", inspectionFindingEventKinds)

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
		// null identifies workflows admitted before durable reporting
		progressRevision: integer("progress_revision"),
		// Null keeps already dispatched workflows on their original policy.
		findingBudgetCents: integer("finding_budget_cents"),
		// Include unsettled finder holds at receipt precision under the dispatch lock.
		finderCommittedCents: numeric("finder_committed_cents"),
		stopRequestedAt: timestamp("stop_requested_at", { withTimezone: true }),
		findingEndedAt: timestamp("finding_ended_at", { withTimezone: true }),
		resumedFrom: text("resumed_from"),
		inheritedCents: integer("inherited_cents").notNull().default(0),
		reportGaps: encryptedJson("report_gaps").$type<InspectionGap[]>(),
		recoveryMetrics: jsonb("recovery_metrics").$type<Record<string, number>>(),
		outageStartedAt: timestamp("outage_started_at", { withTimezone: true }),
		emailState: text("email_state").$type<"waiting" | "report" | "episode" | "sent">(),
		terminalEventSent: boolean("terminal_event_sent").notNull().default(false),
		stageDurationsMs: jsonb("stage_durations_ms").$type<Record<string, number>>(),
		sourceReadMetrics: jsonb("source_read_metrics").$type<Record<string, number>>(),
		stage: inspectionStage("stage").notNull().default("pinning"),
		// the pinned commit, null until the pin stores it, the first line of its message, encrypted and null if the pin
		// could not read it, and the size that pin measured
		commitSha: text("commit_sha"),
		commitSubject: encryptedText("commit_subject"),
		// Historical costs remain separate from the owner’s monthly budget.
		isPlatformSponsored: boolean("uses_free_public_inspection_allowance").notNull().default(false),
		inspectionPayer: text("inspection_payer").$type<"platform" | "customer">().notNull().default("platform"),
		// keep the platform model chosen at the start even if the Topic changes
		pinnedInspectionModel: text("platform_model", { enum: inspectionModels }),
		provider: text("provider").$type<InspectionProvider>(),
		providerModelId: encryptedText("provider_model_id"),
		credentialVersion: integer("credential_version"),
		providerPause: text("provider_pause").$type<InspectionProviderPause>(),
		providerPausedAt: timestamp("provider_paused_at", { withTimezone: true }),
		customerHoldCents: integer("customer_hold_cents").notNull().default(0),
		customerModelCents: integer("customer_model_cents").notNull().default(0),
		readMode: text("read_mode").$type<"full" | "incremental">().notNull().default("full"),
		readReasons: text("read_reasons").array(),
		confirmedCommitSha: text("confirmed_commit_sha"),
		baseCommitSha: text("base_commit_sha"),
		readEstimateCents: integer("read_estimate_cents"),
		changedBytes: bigint("changed_bytes", { mode: "number" }),
		selectionBytes: bigint("selection_bytes", { mode: "number" }),
		inspectionPackageChanges: encryptedPackageChanges("upgrade_rows").$type<{
			rows: import("@carlnotes/contracts/inspectionPackageChanges").InspectionPackageChange[]
			packageCoverageGaps?: import("@carlnotes/contracts/inspectionPackageChanges").PackageCoverageGap[]
			fixGuidanceByPackageChangeActionId?: Record<string, string>
			incomplete: boolean
		}>(),
		skillsUsed:
			encryptedJson("skills_used").$type<import("@carlnotes/contracts/inspectionSkills").InspectionSkillUse>(),
		readEvidence: encryptedReadEvidence("read_evidence"),
		readAlias: text("read_alias"),

		inspectableBytes: bigint("inspectable_bytes", { mode: "number" }),
		// what it read and the repository as read then, which a later change to the Inspection Repository leaves alone
		modulePaths: text("module_paths").array(),
		privateModulePaths: encryptedJson("private_module_paths").$type<string[]>(),
		repositoryVisibility: text("repository_visibility").notNull(),
		githubOwner: text("github_owner").notNull(),
		// the user that the Inspection bills, also after its Topic got another owner
		// who started the Inspection, null for the sweep or a closed account
		billedUserId: text("owner_id")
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
	// one Inspection under way for each Topic, the Topic's Inspections newest first, the billed user's spend by time, and
	// the commit subject's ciphertext
	(table) => [
		uniqueIndex("inspections_topic_running_unique").on(table.topicId).where(sql`${table.status} = 'running'`),
		index("inspections_topic_started_idx").on(table.topicId, table.startedAt),
		index("inspections_owner_started_idx").on(table.billedUserId, table.startedAt),
		// Find open customer holds without reading an owner's completed history.
		index("inspections_customer_holds_idx")
			.on(table.billedUserId, table.id)
			.where(
				sql`${table.inspectionPayer}='customer' and ${table.customerHoldCents}>0 and
			(${table.status}='running' or (${table.status}='succeeded' and ${table.stage}='recording' and ${table.progressRevision} is not null))`,
			),
		// the few Inspections under way, which the reaper reads by when each began
		index("inspections_pending_report_idx")
			.on(table.updatedAt, table.id)
			.where(
				sql`${table.status}='succeeded' and ${table.topicId} is not null and (${table.emailState} in ('waiting','report','episode') or ${table.stage} in ('recording','rendering'))`,
			),
		index("inspections_running_started_idx").on(table.startedAt).where(sql`${table.status} = 'running'`),
		check("inspection_provider_model", toCiphertextCheckSql(table.providerModelId)),
		check("inspections_skills_ciphertext", toJsonCiphertextCheckSql(table.skillsUsed)),
		check("inspections_evidence_ciphertext", toJsonCiphertextCheckSql(table.readEvidence)),
		check("inspection_module_ciphertext", toJsonCiphertextCheckSql(table.privateModulePaths)),
		check("inspection_no_public_paths", sql`${table.repositoryVisibility} = 'public' or ${table.modulePaths} is null`),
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
		// Record the package path rule while the writer has the plaintext. Null marks a legacy path.
		isPackagePathExcluded: boolean("is_package_path_excluded"),
		symbolName: encryptedText("symbol_name").notNull(),
		startLine: integer("start_line").notNull(),
		endLine: integer("end_line").notNull(),
		focusLine: integer("focus_line").notNull(),
		mechanism: encryptedText("mechanism").notNull(),
		fix: encryptedText("fix").notNull(),
		fixSketch: encryptedText("fix_sketch"),
		fixGuidance: encryptedText("fix_guidance"),
		skillEntries:
			encryptedJson("skill_entries").$type<import("@carlnotes/contracts/inspectionSkills").InspectionSkillEntry[]>(),
		securityProof: encryptedJson("security_proof").$type<SecurityProof>(),
		// Identify pending test refreshes without decrypting unrelated proofs. Null means unknown.
		hasCreditedTests: boolean("has_credited_tests"),
		evidenceDigest: encryptedText("evidence_digest"),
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
		// Keep related subjects with the encrypted citations across all Inspection kinds.
		qualityEvidence: encryptedJson("quality_evidence").$type<{
			sites: { path: string; line: number }[]
			relatedSubjects?: InspectionSubject[]
			responsibilities?: string[]
			namingEvidence?: string
		}>(),
		// the real name of each server and path placeholder in the finding's text, null if the text has none
		privateServerPlaceholders: encryptedJson("private_server_placeholders").$type<Record<string, string>>(),
		affectedModules: integer("affected_modules").notNull().default(1),
		affectedSites: integer("affected_sites").notNull().default(1),
		// the rank of up to 30 open or reopened Performance issues and of every open or reopened Quality and Security issue.
		// other issues have no rank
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
		index("inspection_findings_topic_created_idx").on(table.topicId, table.createdAt, table.id),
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
				table.fixGuidance,
				table.evidenceDigest,
				table.title,
				table.note,
			),
		),
		check("inspection_findings_skills_ciphertext", toJsonCiphertextCheckSql(table.skillEntries)),
		check("inspection_findings_proof_ciphertext", toJsonCiphertextCheckSql(table.securityProof)),
		check("inspection_findings_placeholders_ciphertext", toJsonCiphertextCheckSql(table.privateServerPlaceholders)),
	],
)

// Let a field note look up one encrypted name by the opaque placeholder it contains.
export const inspectionServerNames = pgTable(
	"inspection_server_names",
	{
		findingId: text("finding_id")
			.notNull()
			.references(() => inspectionFindings.id, { onDelete: "cascade" }),
		placeholder: text("placeholder").notNull(),
		realName: encryptedText("real_name").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.findingId, table.placeholder] }),
		index("inspection_server_names_placeholder_idx").on(table.placeholder),
		check("inspection_server_names_ciphertext", toCiphertextCheckSql(table.realName)),
		check("inspection_server_names_placeholder", sql`${table.placeholder} ~ '^(private-server|path)-[0-9a-f]{8}$'`),
	],
)

// Store each reader’s rating and optional feedback separately from the finder’s evidence.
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

// One row per physical attempt. The unique receipt prevents a replay counting a charge twice.
export const inspectionModelCalls = pgTable(
	"inspection_model_calls",
	{
		// Copy the billed owner on insert, including dispatches from older workers.
		ownerId: text("owner_id"),
		id: text("id").primaryKey(),
		inspectionId: text("inspection_id")
			.notNull()
			.references(() => inspections.id, { onDelete: "cascade" }),
		startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
		receipt: text("receipt"),
		pendingCents: integer("pending_cents").notNull().default(0),
		measurement: jsonb("measurement").$type<InspectionModelAttempt>().notNull(),
	},
	(table) => [
		index("inspection_model_calls_owner_started_idx").on(table.ownerId, table.startedAt),
		index("inspection_model_calls_pending_owner_idx").on(table.ownerId).where(sql`${table.pendingCents}>0`),
		index("inspection_model_calls_run_idx").on(table.inspectionId, table.startedAt),
		uniqueIndex("inspection_model_calls_receipt_idx").on(table.inspectionId, table.receipt),
	],
)

// encrypted progress and bounded result pages disappear with their Topic
export const inspectionSteps = pgTable(
	"inspection_steps",
	{
		inspectionId: text("inspection_id")
			.notNull()
			.references(() => inspections.id, { onDelete: "cascade" }),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		stepKey: text("step_key").notNull(),
		revision: integer("revision").notNull(),
		cost: numeric("cost", { precision: 12, scale: 6 }).notNull().default("0"),
		payload: encryptedJson("payload"),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.inspectionId, table.stepKey] }),
		index("inspection_steps_created").on(table.createdAt),
	],
)

// private reports have no public lifecycle until comparison commits
export const inspectionReportedFindings = pgTable(
	"inspection_reported_findings",
	{
		inspectionId: text("inspection_id")
			.notNull()
			.references(() => inspections.id, { onDelete: "cascade" }),
		topicId: text("topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		fingerprint: text("fingerprint").notNull(),
		revision: integer("revision").notNull(),
		payload: encryptedJson("payload").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.inspectionId, table.fingerprint] }),
		index("inspection_reports_created").on(table.createdAt),
	],
)
