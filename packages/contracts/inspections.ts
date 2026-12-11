// Health Code Inspections: each inspection kind's constants, the enums an Inspection and an Inspection Finding read
// as, the inspection size limit, the default estimate, a finding's shown lines, and the shapes of the inspection reads
// and requests. a response enum that a later inspection kind extends is a display enum, so an older app reads a new
// value as a label

import { inspectionFindingTypes, inspectionSubjects } from "./inspectionKinds"
import { inspectionPackageChange, packageChangeKinds } from "./inspectionPackageChanges"

export {
	FINDING_TYPE_SUBJECTS,
	type FixPromptShape,
	INSPECTION_KIND_NAMES,
	INSPECTION_KINDS,
	INSPECTION_RECORDING_RESERVATION_CENTS,
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_SUBJECT_NAMES,
	INSPECTION_TOP_FINDING_COUNT,
	INSPECTION_TREE_LIMIT_BYTES,
	type InspectionFindingType,
	type InspectionKindConstants,
	type InspectionSubject,
	inspectionFindingTypes,
	inspectionSubjects,
	MIN_INSPECTION_ESTIMATE_CENTS,
	toDefaultInspectionEstimateCents,
	toInspectionKeptCents,
	toInspectionReservationCents,
	toInspectionSizeText,
	toInspectionStartCents,
	toMegabyteText,
} from "./inspectionKinds"

import { z } from "zod"
import {
	daysOfWeek,
	type InspectionKind,
	inspectionKinds,
	inspectionModels,
	ratings,
	scheduledInspectionFrequencies,
	type Visibility,
	visibilities,
	weeksOfMonth,
} from "./enums"
import { scheduledTimePayload } from "./time"
import { displayEnum } from "./tolerantReads"

// the symbol name of top-level code that no function encloses
export const MODULE_SYMBOL_NAME = "<module>"

// an Inspection Finding's field limits
export const MAX_FINDING_TITLE_CHARS = 80
export const MAX_FINDING_MECHANISM_CHARS = 300
export const MAX_FINDING_FIX_CHARS = 1_000
export const MAX_FINDING_NOTE_CHARS = 200
export const MAX_FIX_SKETCH_LINES = 15

// the lines a finding shows on each side of its focus line, the page size of the findings read by the cursor, and the
// page size of the numbered pages the findings list shows
const SHOWN_LINES_AROUND_FOCUS = 7
export const INSPECTION_FINDINGS_PAGE_SIZE = 50
export const INSPECTION_FINDINGS_LIST_PAGE_SIZE = 10
export const INSPECTION_FINDINGS_FEED_PAGE_SIZE = 5

// the most Inspections a topic page read lists in the Inspection log, newest first, and the rows the log shows a page
// The Topic page includes the newest 20 inspections.
export const INSPECTION_LOG_LIMIT = 20
export const INSPECTION_LOG_PAGE_SIZE = 5

// an Inspection's status, trigger, and stages in the order they run
export const inspectionStatuses = ["running", "succeeded", "failed"] as const
export type InspectionStatus = (typeof inspectionStatuses)[number]
export const inspectionTriggers = ["creation", "manual", "scheduled"] as const
export type InspectionTrigger = (typeof inspectionTriggers)[number]
export const inspectionStages = [
	"pinning",
	"snapshotting",
	"reading",
	"finding",
	"comparing",
	"recording",
	"rendering",
	"done",
] as const
export type InspectionStage = (typeof inspectionStages)[number]

// why an Inspection Repository is paused
export const inspectionPauseReasons = ["archived", "unavailable", "oversized"] as const
export type InspectionPauseReason = (typeof inspectionPauseReasons)[number]

// why an Inspection failed: a pause its pin found, an archive past the reader's stop, the admin's recording pause, a
// rejected reservation or workflow start, the reaper, a deleted Topic, or any other error
export const inspectionFailureReasons = [
	...inspectionPauseReasons,
	"archiveTooLarge",
	"recordingPaused",
	"reservationRejected",
	"workflowStartFailed",
	"reaped",
	"topicDeleted",
	"stopped",
	"error",
] as const
export type InspectionFailureReason = (typeof inspectionFailureReasons)[number]

// why a preview or a create of an inspection Topic is refused
export const INSPECTION_START_UNAVAILABLE = "Carl couldn’t start this inspection. Check the topic and try again."

const inspectionCreateRefusals = [
	"notGitHubRepositoryUrl",
	"notFound",
	"notPublic",
	"archived",
	"planWithoutInspections",
	"overRepositoryLimit",
	"duplicate",
	"overTopicLimit",
	"overSizeLimit",
	"unsupportedStack",
	"unknownModulePath",
	"overTreeLimit",
	"budgetSpent",
	"paused",
	"short",
	"securityModelUnavailable",
] as const
export type InspectionCreateRefusal = (typeof inspectionCreateRefusals)[number]

// why a start of an existing inspection Topic is refused
const inspectionStartRefusals = [
	"planWithoutInspections",
	"unchanged",
	"repositoryPaused",
	"budgetSpent",
	"paused",
	"short",
] as const
export type InspectionStartRefusal = (typeof inspectionStartRefusals)[number]

// why an editor's read of an Inspection Repository's modules or a save of its module paths is refused: the repository reads
// as archived or unavailable, a picked path names no detected module, or what is picked is over the limit
const inspectionRepositoryModulesRefusals = [
	"archived",
	"unavailable",
	"unknownModulePath",
	"overSizeLimit",
	"overTreeLimit",
] as const
export type InspectionRepositoryModulesRefusal = (typeof inspectionRepositoryModulesRefusals)[number]

// an Inspection Finding's status in the read's order, its impact from high to low, and a dismissal's reason
export const inspectionFindingStatuses = ["reopened", "open", "fixedUnverified", "fixed", "dismissed"] as const
export type InspectionFindingStatus = (typeof inspectionFindingStatuses)[number]

// the statuses of an Inspection Finding that still needs a fix, which make its podcast episode chapter actionable
export const actionableInspectionFindingStatuses: InspectionFindingStatus[] = ["reopened", "open"]
export const inspectionFindingImpacts = ["high", "medium", "low"] as const
export type InspectionFindingImpact = (typeof inspectionFindingImpacts)[number]

// each impact's name, as a finding's popup reads it in its metadata line
export const INSPECTION_FINDING_IMPACT_NAMES: Record<InspectionFindingImpact, string> = {
	high: "High",
	medium: "Medium",
	low: "Low",
}

// each impact on its own, as the email reads it
export const INSPECTION_FINDING_IMPACT_LABELS: Record<InspectionFindingImpact, string> = {
	high: `${INSPECTION_FINDING_IMPACT_NAMES.high} impact`,
	medium: `${INSPECTION_FINDING_IMPACT_NAMES.medium} impact`,
	low: `${INSPECTION_FINDING_IMPACT_NAMES.low} impact`,
}

// an Inspection Finding's severity from the worst, its impact times how often its code runs
export const inspectionFindingSeverities = ["critical", "high", "medium", "low"] as const
export type InspectionFindingSeverity = (typeof inspectionFindingSeverities)[number]

// how much work an Inspection Finding's fix takes, from the least to the most, which picks its Fix Prompt's model
// lines
export const inspectionFixEfforts = ["small", "medium", "large"] as const
export type InspectionFixEffort = (typeof inspectionFixEfforts)[number]
export const inspectionDismissalReasons = ["wontFix", "falsePositive"] as const
export type InspectionDismissalReason = (typeof inspectionDismissalReasons)[number]

// what an Inspection Finding Event records
export const inspectionFindingEventKinds = [
	"reported",
	"markedFixed",
	"confirmedFixed",
	"reopened",
	"dismissed",
	"restored",
] as const
export type InspectionFindingEventKind = (typeof inspectionFindingEventKinds)[number]

// what a finding pass used: its turns, its compactions, and its tokens by price
export type InspectionFindingUsage = {
	turnCount: number
	compactionCount: number
	inputTokens: number
	cacheReadTokens: number
	cacheWriteTokens: number
	outputTokens: number
}

// the response enums that a later inspection kind or rule extends
export const inspectionKindDisplay = displayEnum(inspectionKinds)
const inspectionFindingTypeDisplay = displayEnum(inspectionFindingTypes)
export const inspectionSubjectDisplay = displayEnum(inspectionSubjects)
export const inspectionStageDisplay = displayEnum(inspectionStages)
export const inspectionPauseReasonDisplay = displayEnum(inspectionPauseReasons)
export const inspectionFailureReasonDisplay = displayEnum(inspectionFailureReasons)
// the refusals' enums
const inspectionCreateRefusalDisplay = displayEnum(inspectionCreateRefusals)
const inspectionStartRefusalDisplay = displayEnum(inspectionStartRefusals)
const inspectionRepositoryModulesRefusalDisplay = displayEnum(inspectionRepositoryModulesRefusals)

// an inspection Topic's repository line on its page: its Inspection Repository, and its last Inspection's commit and
// status, both null before its first Inspection pins a commit. the pause reason and the last Inspection's failure
// reason are set for whoever may edit the Topic alone
export const inspectionReadFields = {
	readMode: z.enum(["full", "incremental"]).optional(),
	baseCommitSha: z.string().nullable().optional(),
	readReasons: z.array(z.string()).nullable().optional(),
	isProviderPaused: z.boolean().optional(),
}
/**
 * Returns an inspection Topic's visibility, where a public choice becomes private for a private repository, which the
 * picker's choice can outlive, and for a Security Topic, which is never public.
 */
export function toInspectionVisibility({
	visibility = "invite",
	isPrivateRepository = false,
	inspectionKind,
}: {
	visibility?: Visibility
	isPrivateRepository?: boolean
	inspectionKind?: InspectionKind
} = {}): Visibility {
	const isNeverPublic = isPrivateRepository || inspectionKind === "security"
	return isNeverPublic && visibility === "public" ? "private" : visibility
}

// what a change that would make a Security Topic public is refused with
export const SECURITY_VISIBILITY_REFUSAL = "Security inspections can't be public."

/**
 * Returns whether a change would make a Security Topic public.
 */
export function isSecurityVisibilityRefused(
	inspectionKind: string | null | undefined,
	visibility: Visibility | null | undefined,
): boolean {
	return inspectionKind === "security" && visibility === "public"
}

export const inspectionRepositoryLine = z.object({
	isVisibilityLocked: z.boolean().optional(),
	isPrivateRepository: z.boolean().optional(),
	...inspectionReadFields,
	frequency: z.enum(["weekly", "monthly", "push"]).optional(),
	canScheduleWeekly: z.boolean().optional(),
	githubOwner: z.string(),
	githubName: z.string(),
	commitSha: z.string().nullable(),
	// the first line of that commit's message, null if GitHub did not return it. absent from an api older than the field
	commitSubject: z.string().nullable().optional(),
	// the workspaces each Inspection reads, null for the whole repository. absent from an api older than the field
	modulePaths: z.array(z.string()).nullable().optional(),
	// how many workspaces the repository has, null before the count is written. absent from an api older than the field
	moduleCount: z.number().int().nonnegative().nullable().optional(),
	// which of a UTC month's scheduled weekdays a monthly Inspection starts on. absent from an api older than the field
	scheduledWeekOfMonth: displayEnum(weeksOfMonth).optional(),
	inspectionStatus: z.enum(inspectionStatuses).nullable(),
	pauseReason: inspectionPauseReasonDisplay.nullable(),
	failureReason: inspectionFailureReasonDisplay.nullable(),
})
export type InspectionRepositoryLineData = z.infer<typeof inspectionRepositoryLine>

// a run of lines in a file, both ends counted
export type LineRange = { startLine: number; endLine: number }

/**
 * Returns the lines a finding shows: the lines before its focus line, that line, and the lines after it, in a window
 * that shifts to stay inside the finding's range. A range shorter than the window shows whole.
 */
export function toShownLines({ startLine, endLine, focusLine }: LineRange & { focusLine: number }): LineRange {
	// a range no longer than the window shows whole
	const windowLength = SHOWN_LINES_AROUND_FOCUS * 2 + 1
	if (endLine - startLine + 1 <= windowLength) {
		return { startLine, endLine }
	}

	// otherwise the window centers on the focus line and shifts back inside the range
	const lastWindowStart = endLine - windowLength + 1
	const windowStart = Math.min(Math.max(focusLine - SHOWN_LINES_AROUND_FOCUS, startLine), lastWindowStart)
	return { startLine: windowStart, endLine: windowStart + windowLength - 1 }
}

/**
 * Returns a file's name without its folders, as "membersRoute.ts" for "apps/api/team/membersRoute.ts".
 */
export function toFileName(filePath: string): string {
	return filePath.split("/").at(-1) || filePath
}

/**
 * Returns the GitHub permalink of a run of lines in a repository's file at a commit.
 */
export function toGitHubPermalink({
	githubOwner,
	githubName,
	commitSha,
	filePath,
	startLine,
	endLine,
}: LineRange & { githubOwner: string; githubName: string; commitSha: string; filePath: string }): string {
	// each path segment is encoded, and the slashes between them are kept
	const encodedPath = filePath.split("/").map(encodeURIComponent).join("/")
	return `https://github.com/${githubOwner}/${githubName}/blob/${commitSha}/${encodedPath}#L${startLine}-L${endLine}`
}

// the module that holds every file outside the workspace members, the files at the root among them
export const ROOT_MODULE_PATH = "."

// The preview and repository reader use the same per-file limit.
export const INSPECTABLE_FILE_SIZE_LIMIT_BYTES = 200_000

// a repository module and its inspectable bytes
const repositoryModule = z.object({ path: z.string(), inspectableBytes: z.number().int().nonnegative() })
export type RepositoryModule = z.infer<typeof repositoryModule>

// an Inspection Finding as every read returns it, with its shown lines' permalink and without its fix sketch
const inspectionFinding = z.object({
	id: z.string(),
	findingType: inspectionFindingTypeDisplay,
	subject: inspectionSubjectDisplay.nullable().optional(),
	packageChange: inspectionPackageChange.optional(),
	filePath: z.string(),
	symbolName: z.string(),
	startLine: z.number().int().positive(),
	endLine: z.number().int().positive(),
	focusLine: z.number().int().positive(),
	mechanism: z.string().max(MAX_FINDING_MECHANISM_CHARS),
	fix: z.string().max(MAX_FINDING_FIX_CHARS),
	impact: z.enum(inspectionFindingImpacts),
	status: z.enum(inspectionFindingStatuses),
	issueDismissalReason: z.enum(inspectionDismissalReasons).nullable(),
	note: z.string().max(MAX_FINDING_NOTE_CHARS).nullable(),
	// whether the latest Inspection left the finding's file outside what it read, and whether that Inspection first
	// reported it
	isNotInspected: z.boolean(),
	isNew: z.boolean(),
	lastSeenCommitSha: z.string(),
	// the first line of that commit's message, null if GitHub did not return it. absent from an api older than the field
	lastSeenCommitSubject: z.string().nullable().optional(),
	lastSeenAt: z.string(),
	permalink: z.string(),
	// a few plain words that say what goes wrong, null until a model writes them after the finding pass, and the reader's
	// own thumbs and the words beside them, null if none or signed out. each is absent from an api older than the field
	title: z.string().max(MAX_FINDING_TITLE_CHARS).nullable().optional(),
	rating: z.enum(ratings).nullable().optional(),
	ratingNote: z.string().nullable().optional(),
})
export type InspectionFinding = z.infer<typeof inspectionFinding>

// the latest Inspection's counts of what changed
export const inspectionFindingCounts = z.object({
	newCount: z.number().int().nonnegative(),
	fixedCount: z.number().int().nonnegative(),
	stillOpenCount: z.number().int().nonnegative(),
	reopenedCount: z.number().int().nonnegative(),
})
export type InspectionFindingCounts = z.infer<typeof inspectionFindingCounts>

/** Formats the nonzero counts shared by the inspection summary and its email. */
export function toInspectionFindingCountsText(
	{ newCount, fixedCount, stillOpenCount, reopenedCount }: Partial<InspectionFindingCounts>,
	separator: string,
): string {
	return [
		newCount && `${newCount} new`,
		fixedCount && `${fixedCount} fixed`,
		stillOpenCount && `${stillOpenCount} still open`,
		reopenedCount && `${reopenedCount} reopened`,
	]
		.filter(Boolean)
		.join(separator)
}

// the findings read's query: one or more statuses, comma separated, and either the cursor of the page before or the
// number of a list page, counted from 1
const issueTypes = [...inspectionSubjects, ...packageChangeKinds] as const
export type InspectionIssueType = (typeof issueTypes)[number]
export const inspectionFindingsQuery = z.object({
	issueTypes: z
		.string()
		.max(400)
		.optional()
		.transform((value) => value?.split(",").filter(Boolean))
		.pipe(z.array(z.enum(issueTypes)).max(issueTypes.length).optional()),
	statuses: z
		.string()
		.optional()
		.transform((statuses) => statuses?.split(",").filter(Boolean))
		.pipe(z.array(z.enum(inspectionFindingStatuses)).optional()),
	cursor: z.string().optional(),
	page: z.coerce.number().int().min(1).max(10_000).optional(),
	pageSize: z.coerce
		.number()
		.pipe(z.literal([INSPECTION_FINDINGS_FEED_PAGE_SIZE, INSPECTION_FINDINGS_LIST_PAGE_SIZE]))
		.optional(),
	// one subject that narrows the findings, from a report card's row, and only the findings the latest Inspection read,
	// which are the ones the report card counts
	subject: z.enum(inspectionSubjects).optional(),
	isInspected: z.enum(["true"]).optional(),
	sort: z.enum(["rank", "recent"]).optional(),
})

// one page of a Topic's Inspection Findings, the next cursor if more remain, how many findings the statuses match, and
// the latest Inspection's counts
export const inspectionFindingsResponse = z.object({
	filterCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
	inspectionPackageChanges: z.array(inspectionPackageChange).optional(),
	isPackageCoverageIncomplete: z.boolean().optional(),
	packageInspectionSnapshot: z
		.object({
			date: z.string(),
			commitSha: z.string().nullable(),
			repository: z.object({ githubOwner: z.string(), githubName: z.string() }).optional(),
		})
		.optional(),
	findings: z.array(inspectionFinding),
	nextCursor: z.string().nullable(),
	findingCount: z.number().int().nonnegative(),
	counts: inspectionFindingCounts.nullable(),
	// whether the signed-in reader may read the findings' Fix Prompts and update the findings, which a list away from
	// the Topic's page reads here. absent for a visitor and from an api older than the fields
	canReadFixPrompts: z.boolean().optional(),
	canUpdateInspectionFindings: z.boolean().optional(),
})
export type InspectionFindingsResponse = z.infer<typeof inspectionFindingsResponse>
export type InspectionPackageChangePage = Pick<
	InspectionFindingsResponse,
	"inspectionPackageChanges" | "isPackageCoverageIncomplete" | "packageInspectionSnapshot"
>

// a dismissal's request, which names its reason
export const inspectionFindingDismissPayload = z.object({ issueDismissalReason: z.enum(inspectionDismissalReasons) })

// one Inspection Finding as its popup reads it, by its id
export const inspectionFindingResponse = z.object({ finding: inspectionFinding })
export type InspectionFindingResponse = z.infer<typeof inspectionFindingResponse>

// an update the finding's status no longer allows: why, and the status the finding has now
export const inspectionFindingUpdateRefusalResponse = z.object({
	error: z.string(),
	findingStatus: z.enum(inspectionFindingStatuses),
})
export type InspectionFindingUpdateRefusalResponse = z.infer<typeof inspectionFindingUpdateRefusalResponse>

// the preview's request: a repository url, an inspection kind, and the module paths picked, if any
export const inspectionPreviewPayload = z.object({
	githubGrantId: z.uuid().optional(),
	repositoryUrl: z.string().trim().min(1).max(2000),
	inspectionKind: z.enum(inspectionKinds),
	inspectionModel: z.enum(inspectionModels).optional(),
	modulePaths: z.array(z.string().min(1)).max(200).optional(),
})
export type InspectionPreviewPayload = z.infer<typeof inspectionPreviewPayload>

// the preview: the repository, its modules, the measured size of what is picked, and the inspection estimate
export const inspectionPreviewResponse = z.object({
	isUsingCustomerModel: z.boolean().optional(),
	// the customer model key's model that a Security inspection runs on
	customerModelId: z.string().optional(),
	isPrivateRepository: z.boolean().optional(),
	commitSha: z.string().optional(),
	frequency: z.enum(["weekly", "monthly", "push"]).optional(),
	canScheduleWeekly: z.boolean().optional(),
	githubOwner: z.string(),
	githubName: z.string(),
	// the new Topic's default title, the repository's name as capitalized words and the kind's name, as "Bean Market
	// Performance inspection" for bean-market
	topicName: z.string(),
	modules: z.array(repositoryModule),
	inspectableBytes: z.number().int().nonnegative(),
	estimateCents: z.number().int().positive(),
})
export type InspectionPreviewResponse = z.infer<typeof inspectionPreviewResponse>

const inspectionPayer = z.enum(["platform", "customer"])

// the create's request: the preview's fields, the Topic's title and tags, its visibility, the UTC time, the weekday, and
// the week of the month of its scheduled Inspections, and the Team that owns it, if any. a create with no title takes
// the preview's default title
export const inspectionCreatePayload = z.strictObject({
	expectedInspectionPayer: inspectionPayer.optional(),
	// Version 0.1.0 sends this field. The route checks consent before creating a paid inspection.
	usesFreePublicInspectionAllowance: z.boolean().optional(),
	...inspectionPreviewPayload.shape,
	expectedCommitSha: z.string().max(64).optional(),
	expectedEstimateCents: z.number().int().positive().optional(),
	name: z.string().trim().min(1).optional(),
	tags: z.array(z.string().trim().min(1)).optional(),
	visibility: z.enum(visibilities).optional(),
	scheduledTime: scheduledTimePayload.optional(),
	scheduledDayOfWeek: z.enum(daysOfWeek).optional(),
	scheduledFrequency: z.enum(scheduledInspectionFrequencies).optional(),
	scheduledWeekOfMonth: z.enum(weeksOfMonth).optional(),
	teamId: z.string().min(1).optional(),
})
export type InspectionCreatePayload = Omit<z.infer<typeof inspectionCreatePayload>, "usesFreePublicInspectionAllowance">

// the create: the new inspection Topic and its first Inspection
export const inspectionCreateResponse = z.object({ topicId: z.string(), inspectionId: z.string() })
export type InspectionCreateResponse = z.infer<typeof inspectionCreateResponse>

// a refused preview or create: the refusal, the cents short if the start gate refused it, and, for a repository over
// the limit with no module picked, its modules and measured size, so the dialog opens the picker
export const inspectionCreateRefusalResponse = z.object({
	isUsingCustomerModel: z.boolean().optional(),
	unsupportedWorkspaces: z.array(z.string()).optional(),
	refusal: inspectionCreateRefusalDisplay,
	shortCents: z.number().int().positive().optional(),
	modules: z.array(repositoryModule).optional(),
	inspectableBytes: z.number().int().nonnegative().optional(),
})
export type InspectionCreateRefusalResponse = z.infer<typeof inspectionCreateRefusalResponse>

// a start: the Inspection it started, or the one already under way that it returned
export const inspectionStartResponse = z.object({ inspectionId: z.string(), isAlreadyUnderWay: z.boolean() })
export type InspectionStartResponse = z.infer<typeof inspectionStartResponse>

// a stop: the running Inspection stopped, or none was running
export const inspectionStopResponse = z.object({ status: z.enum(["stopped", "idle"]) })
export type InspectionStopResponse = z.infer<typeof inspectionStopResponse>

// a refused start: the refusal, and the cents short if the start gate refused it
export const inspectionStartRefusalResponse = z.object({
	refusal: inspectionStartRefusalDisplay,
	shortCents: z.number().int().positive().optional(),
})
export type InspectionStartRefusalResponse = z.infer<typeof inspectionStartRefusalResponse>

// one of a Topic's latest succeeded Inspections: its total cost in dollars, with its podcast episode and topic video,
// and the measured size it read
const succeededInspectionCost = z.object({
	totalCostDollars: z.number().nonnegative(),
	inspectableBytes: z.number().int().nonnegative(),
})
export type SucceededInspectionCost = z.infer<typeof succeededInspectionCost>

// the picker of an Inspection Repository: its modules with their sizes at the default branch's commit, the module paths it
// picks, null for the whole repository, the measured size of what is picked, and the Topic's latest succeeded
// Inspections, which scale its estimate. absent from an api older than the field
export const inspectionRepositoryModulesResponse = z.object({
	inspectionModel: z.enum(inspectionModels).optional(),
	modules: z.array(repositoryModule),
	modulePaths: z.array(z.string()).nullable(),
	inspectableBytes: z.number().int().nonnegative(),
	succeededInspectionCosts: z.array(succeededInspectionCost).optional(),
})
export type InspectionRepositoryModulesResponse = z.infer<typeof inspectionRepositoryModulesResponse>

// an editor's save of an Inspection Repository's module paths, where none picks the whole repository
export const inspectionRepositoryModulePathsPayload = z.object({ modulePaths: z.array(z.string().min(1)).max(200) })

// a saved pick: the stored module paths, the measured size, and the pause that remains, if any
export const inspectionRepositoryModulePathsResponse = z.object({
	modulePaths: z.array(z.string()).nullable(),
	inspectableBytes: z.number().int().nonnegative(),
	pauseReason: inspectionPauseReasonDisplay.nullable(),
})
export type InspectionRepositoryModulePathsResponse = z.infer<typeof inspectionRepositoryModulePathsResponse>

// a refused read or save of the modules, and, for a pick over the limit, every module with its size and the measured
// size, so the picker stays open
export const inspectionRepositoryModulesRefusalResponse = z.object({
	refusal: inspectionRepositoryModulesRefusalDisplay,
	modules: z.array(repositoryModule).optional(),
	inspectableBytes: z.number().int().nonnegative().optional(),
})
export type InspectionRepositoryModulesRefusalResponse = z.infer<typeof inspectionRepositoryModulesRefusalResponse>

// an editor's Check again: the pause reason that remains, or null if the pause cleared
export const inspectionRepositoryCheckResponse = z.object({ pauseReason: inspectionPauseReasonDisplay.nullable() })
export type InspectionRepositoryCheckResponse = z.infer<typeof inspectionRepositoryCheckResponse>

/** A signed estimate authorizes one exact branch head, selection and read policy. */
const inspectionReadEstimate = z.object({
	baseCommitSha: z.string().nullable().optional(),
	payer: inspectionPayer,
	platformHoldCents: z.number().int().nonnegative(),
	customerHoldCents: z.number().int().nonnegative(),
	mode: z.enum(["full", "incremental"]),
	reasons: z.array(z.string()),
	commitSha: z.string(),
	estimateCents: z.number().int().positive(),
	changedBytes: z.number().int().nonnegative(),
	totalBytes: z.number().int().positive(),
	ownerFull: z.boolean(),
	confirmation: z.string(),
})
export type InspectionReadPreview = z.infer<typeof inspectionReadEstimate>
export const inspectionReadPreview = inspectionReadEstimate.extend({
	fullInspection: inspectionReadEstimate.optional(),
})

export const repositoryPicker = z.object({
	repositories: z.array(z.object({ id: z.uuid(), fullName: z.string(), isPrivate: z.boolean() })),
})

/** Count each option across pages, applying only the other group of filters. Reopened issues count as Open. */
export function toInspectionFilterCounts(
	groups: { status: InspectionFindingStatus; types: InspectionIssueType[]; count: number }[],
	statuses?: InspectionFindingStatus[],
	issueTypes?: InspectionIssueType[],
): Record<string, number> {
	// count each group once under its status and once under each of its types
	const counts: Record<string, number> = {}
	for (const { status, types, count } of groups) {
		// An issue matching two checked types still contributes once to its status.
		if (!issueTypes?.length || types.some((type) => issueTypes.includes(type))) {
			const key = actionableInspectionFindingStatuses.includes(status) ? "actionable" : status
			counts[key] = (counts[key] ?? 0) + count
		}
		// each type counts its group once, under the checked statuses
		if (!statuses?.length || statuses.includes(status)) {
			for (const type of new Set(types)) {
				counts[type] = (counts[type] ?? 0) + count
			}
		}
	}
	return counts
}
