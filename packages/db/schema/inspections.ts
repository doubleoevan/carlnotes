import { DEFAULT_INSPECTION_MODEL, inspectionModels, scheduledInspectionFrequencies } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import {
	type InspectionFailureReason,
	type InspectionGap,
	type InspectionSubject,
	inspectionFindingTypes,
	inspectionPauseReasons,
	inspectionStages,
	inspectionStatuses,
	inspectionSubjects,
	inspectionTriggers,
} from "@carlnotes/contracts/inspections"
import type { SecurityProof } from "@carlnotes/contracts/securityProof"

// the Inspection tables: each inspection Topic's Inspection Repository, its Inspections, its Inspection
// Findings with each reader's thumbs on them, its field notes with each rater's thumbs on them, and the Inspection
// Finding Events

import {
	type InspectionFindingCounts,
	type InspectionFindingUsage,
	inspectionDismissalReasons,
	inspectionFindingEventKinds,
	inspectionFindingImpacts,
	inspectionFindingSeverities,
	inspectionFindingStatuses,
} from "@carlnotes/contracts/inspectionFindings"
import type {
	InspectionProvider,
	InspectionProviderPause,
	InspectionRole,
	InventoryModel,
	ProviderCredential,
} from "@carlnotes/contracts/inspectionProviders"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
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
	visibility,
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

// A short-lived single-use state for each redirect. OAuth codes and provider credentials never enter this table.
export const githubSetupStates = pgTable(
	"github_setup_states",
	{
		stateHash: text("state_hash").primaryKey(),
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		installationId: bigint("installation_id", { mode: "number" }),
		expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
	},
	(table) => [index("github_setup_expiry_idx").on(table.expiresAt)],
)

// The model inventory is scoped to the same owner and version as the secret.
// Removal erases both without allowing a later credential to reuse the version.
export const inspectionConnections = pgTable(
	"inspection_connections",
	{
		ownerId: text("owner_id")
			.primaryKey()
			.references(() => users.id, { onDelete: "cascade" }),
		version: integer("version").notNull(),
		provider: text("provider").$type<InspectionProvider>().notNull(),
		credential: encryptedJson("credential").$type<ProviderCredential>(),
		inventory: encryptedJson("inventory").$type<InventoryModel[]>(),
		checkedAt: timestamp("checked_at", { withTimezone: true }),
		stale: boolean("stale").notNull().default(true),
		selectedModel: encryptedText("selected_model"),
		credentialVersion: integer("credential_version").notNull().default(1),
		monthlyLimitCents: integer("monthly_limit_cents").notNull(),
		...timestamps(),
	},
	(t) => [
		check("inspection_connection_json", toJsonCiphertextCheckSql(t.credential, t.inventory)),
		check("inspection_connection_selection", toCiphertextCheckSql(t.selectedModel)),
		check("inspection_connection_limit", sql`${t.monthlyLimitCents}>0 and ${t.version}>0`),
	],
)

// Authentication, replacement and removal leave an event, never an old copy of a secret.
export const inspectionConnectionEvents = pgTable(
	"inspection_connection_events",
	{
		id: primaryId(),
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		action: text("action").$type<"connect" | "refresh" | "select" | "remove" | "rotate" | "failed">().notNull(),
		provider: text("provider").$type<InspectionProvider>().notNull(),
		version: integer("version").notNull(),
		modelId: encryptedText("model_id"),
		createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
	},
	(t) => [
		check("inspection_event_model", toCiphertextCheckSql(t.modelId)),
		index("inspection_event_owner").on(t.ownerId, t.createdAt),
	],
)

// Only an evaluated provider, exact deployment context and revision can authorize a model.
export const inspectionExecutionModels = pgTable(
	"inspection_execution_models",
	{
		id: primaryId(),
		inspectionKind: inspectionKind("inspection_kind").notNull(),
		provider: text("provider").$type<InspectionProvider>().notNull(),
		modelId: text("model_id").notNull(),
		context: text("context").notNull(),
		version: text("version").notNull(),
		roles: jsonb("roles").$type<InspectionRole[]>().notNull(),
		rates: jsonb("rates").$type<InspectionModelAttempt["rates"]>(),
		verifiedAt: timestamp("verified_at", { withTimezone: true }),
		efforts: jsonb("efforts").$type<("high" | "xhigh")[]>().notNull(),
		passed: boolean("passed").notNull(),
		recommended: boolean("recommended").notNull().default(false),
		...timestamps(),
	},
	(t) => [
		uniqueIndex("inspection_execution_identity").on(t.inspectionKind, t.provider, t.modelId, t.context, t.version),
	],
)

// The installation is shared at GitHub. Each owner must prove access separately.
export const githubRepositoryGrants = pgTable(
	"github_repository_grants",
	{
		id: primaryId(),
		ownerId: text("owner_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		installationId: bigint("installation_id", { mode: "number" }).notNull(),
		githubUserId: bigint("github_user_id", { mode: "number" }),
		generation: integer("generation").notNull().default(1),
		githubRepositoryId: bigint("github_repository_id", { mode: "number" }).notNull(),
		fullName: encryptedText("full_name").notNull(),
		isPrivate: boolean("is_private").notNull(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("github_owner_repository_idx").on(table.ownerId, table.githubRepositoryId),
		index("github_installation_idx").on(table.installationId),
		check("github_grant_ciphertext", toCiphertextCheckSql(table.fullName)),
	],
)

// GitHub retries the same delivery ID. Claim it in the transaction that changes access.
export const githubAppDeliveries = pgTable("github_app_deliveries", {
	id: text("id").primaryKey(),
	cleanupTopicIds: text("cleanup_topic_ids").array(),
	receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
})

// the repository of one inspection Topic, keyed by the Topic
export const inspectionRepositories = pgTable(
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
		// Retained only for the previous release during a rolling deployment.
		legacyPublicInspection: boolean("uses_free_public_inspection_allowance").notNull().default(false),
		readBaseline: encryptedReadEvidence("read_baseline"),
		// An owner's ordered choices survive a canceled plan change. They only limit work above the actual plan capacity.
		repositoryPriority: integer("repository_priority"),
		firstPushAt: timestamp("first_push_at", { withTimezone: true }),
		latestPushAt: timestamp("latest_push_at", { withTimezone: true }),
		lastPushInspectionAt: timestamp("last_push_inspection_at", { withTimezone: true }),
		// when the sweep next checks whether a scheduled Inspection is due, null for a row it has not checked yet. a write
		// that can make one due earlier sets it to the current time
		nextInspectionCheckAt: timestamp("next_inspection_check_at", { withTimezone: true }),
		githubGrantId: text("github_grant_id").references(() => githubRepositoryGrants.id, { onDelete: "restrict" }),
		defaultBranch: text("default_branch").notNull(),
		privateRepository: encryptedJson("private_repository").$type<{
			githubOwner: string
			githubName: string
			defaultBranch: string
		}>(),
		repositoryVisibility: text("repository_visibility").notNull(),
		// the picked repository modules, sorted, with "." for the root files. null means the whole repository
		modulePaths: text("module_paths").array(),
		privateModulePaths: encryptedJson("private_module_paths").$type<string[]>(),
		// the measured size of the module paths, or of the whole repository, written at the create and at each pin
		inspectableBytes: bigint("inspectable_bytes", { mode: "number" }).notNull(),
		// how many repository modules the repository has, written at the create, at a pick's save, and at each pin.
		// null for a row from before the count
		moduleCount: integer("module_count"),
		inspectionModel: text("inspection_model", { enum: inspectionModels }).notNull().default(DEFAULT_INSPECTION_MODEL),
		// null keeps the plan schedule of a Topic created before owners could pick a frequency
		scheduledFrequency: text("scheduled_frequency", { enum: scheduledInspectionFrequencies }),
		// which of a UTC month's scheduled weekdays a monthly scheduled Inspection starts on
		scheduledWeekOfMonth: weekOfMonth("scheduled_week_of_month").notNull().default("first"),
		// the last succeeded Inspection's commit, and when the sweep last read the default branch
		inspectedCommitSha: text("inspected_commit_sha"),
		commitCheckedAt: timestamp("commit_checked_at", { withTimezone: true }),
		// when the owner was last told that a scheduled Inspection was skipped for budget
		budgetNoticeSentAt: timestamp("budget_notice_sent_at", { withTimezone: true }),
		// when and why the Inspection Repository was paused, both null if it is not
		pausedAt: timestamp("paused_at", { withTimezone: true }),
		pauseReason: inspectionPauseReason("pause_reason"),
		// Separate losing the App from losing public access to the repository.
		accessChange: text("access_change", {
			enum: [
				"checking",
				"checkingArchive",
				"moved",
				"recovered",
				"removed",
				"lost",
				"private",
				"deleted",
				"unavailable",
			],
		}),
		visibilityBeforePause: visibility("visibility_before_pause"),
		scheduleResumedAt: timestamp("schedule_resumed_at", { withTimezone: true }),
		// when the owner took the Topic over from a former owner, null for a Topic that was never taken over
		takenOverAt: timestamp("taken_over_at", { withTimezone: true }),
		...timestamps(),
	},
	// one inspection Topic for each owner, repository, and inspection kind, and a pause that holds both of its columns
	(table) => [
		uniqueIndex("free_public_inspection_owner_kind")
			.on(table.ownerId, table.inspectionKind)
			.where(sql`${table.legacyPublicInspection}`),
		check(
			"free_public_repository",
			sql`not ${table.legacyPublicInspection} or (${table.githubGrantId} is null and ${table.repositoryVisibility} = 'public')`,
		),
		check(
			"topic_repository_private_fields",
			toJsonCiphertextCheckSql(table.privateRepository, table.privateModulePaths),
		),
		check(
			"topic_repository_no_public_paths",
			sql`${table.repositoryVisibility} = 'public' or ${table.modulePaths} is null`,
		),
		index("inspection_repository_grant_idx").on(table.githubGrantId),
		// the Inspection Repositories the sweep checks, the longest waiting first
		index("topic_repositories_next_check_idx")
			.on(table.nextInspectionCheckAt.asc().nullsFirst(), table.topicId)
			.where(sql`${table.pausedAt} is null`),
		uniqueIndex("topic_repositories_owner_repository_kind_unique").on(
			table.ownerId,
			table.githubRepositoryId,
			table.inspectionKind,
		),
		check("topic_repositories_baseline_ciphertext", toJsonCiphertextCheckSql(table.readBaseline)),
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

// a field note's status: active while the next Inspection reads it, outdated once an Inspection says it no longer
// holds, and rejected once a rater gives it a thumbs-down with no note
const inspectionFieldNoteStatuses = ["active", "outdated", "rejected"] as const

// Retain repository facts and owner decisions for subsequent Inspections.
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

// One row per physical attempt. The unique receipt prevents a replay counting a charge twice.
export const inspectionModelCalls = pgTable(
	"inspection_model_calls",
	{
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
		index("inspection_model_calls_run_idx").on(table.inspectionId, table.startedAt),
		uniqueIndex("inspection_model_calls_receipt_idx").on(table.inspectionId, table.receipt),
	],
)

// Pool identity includes the billing owner, team, and immutable GitHub repository. Never reuse an old owner's evidence.
export const repositoryTakeaways = pgTable(
	"repository_takeaways",
	{
		id: primaryId(),
		pool: text("pool").notNull(),
		sourceTopicId: text("source_topic_id")
			.notNull()
			.references(() => topics.id, { onDelete: "cascade" }),
		sourceVisibility: text("source_visibility").notNull(),
		tag: text("tag", { enum: ["product", "performance", "security", "upgrades", "quality"] }).notNull(),
		identity: text("identity").notNull(),
		evidence: encryptedJson("evidence")
			.$type<{ text: string; path: string; line: number; symbol: string; digest: string }>()
			.notNull(),
		learnedSha: text("learned_sha").notNull(),
		outdatedSha: text("outdated_sha"),
		outdatedAt: timestamp("outdated_at", { withTimezone: true }),
		status: text("status", { enum: inspectionFieldNoteStatuses }).notNull().default("active"),
		version: integer("version").notNull().default(1),
		...timestamps(),
	},
	(table) => [
		index("repository_takeaways_pool_idx").on(table.pool, table.status),
		index("repository_takeaways_source_idx").on(table.sourceTopicId),
		check("repository_takeaways_ciphertext", toJsonCiphertextCheckSql(table.evidence)),
	],
)
// Append-only votes preserve the order of overlapping corrections. Read the last version for each actor.
export const repositoryTakeawayFeedback = pgTable(
	"repository_takeaway_feedback",
	{
		takeawayId: text("takeaway_id")
			.notNull()
			.references(() => repositoryTakeaways.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		version: integer("version").notNull(),
		rating: rating("rating"),
		note: encryptedText("note"),
		...timestamps(),
	},
	(table) => [
		primaryKey({ columns: [table.takeawayId, table.version] }),
		index("repository_takeaway_feedback_actor_idx").on(table.userId),
		check("repository_takeaway_feedback_ciphertext", toCiphertextCheckSql(table.note)),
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
