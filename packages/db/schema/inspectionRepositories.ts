import { DEFAULT_INSPECTION_MODEL, inspectionModels, scheduledInspectionFrequencies } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import type {
	InspectionProvider,
	InspectionRole,
	InventoryModel,
	ProviderCredential,
} from "@carlnotes/contracts/inspectionProviders"
import { inspectionPauseReasons } from "@carlnotes/contracts/inspections"
import { sql } from "drizzle-orm"
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core"
import {
	encryptedJson,
	encryptedReadEvidence,
	encryptedText,
	inspectionKind,
	primaryId,
	timestamps,
	toCiphertextCheckSql,
	toJsonCiphertextCheckSql,
	visibility,
	weekOfMonth,
} from "./columns"
import { topics } from "./topics"
import { users } from "./users"

/** @public Drizzle Kit uses this export to generate the enum before creating the table. */
export const inspectionPauseReason = pgEnum("inspection_pause_reason", inspectionPauseReasons)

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
