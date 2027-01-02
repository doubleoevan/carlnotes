// Health Code Inspections: each inspection kind's constants, the enums an Inspection reads as, the inspection size
// limit, the default estimate, an inspection Topic's visibility, a repository's modules, and the shapes of an inspection
// Topic's preview and create and of an Inspection's start and stop. a response enum that a later inspection kind extends
// is a display enum, so an older app reads a new value as a label

import { inspectionSubjects } from "./inspectionKinds"

export {
	INSPECTION_RECORDING_RESERVATION_CENTS,
	INSPECTION_SIZE_LIMIT_BYTES,
	INSPECTION_TREE_LIMIT_BYTES,
	toDefaultInspectionEstimateCents,
	toInspectionKeptCents,
	toInspectionReservationCents,
	toInspectionSizeText,
	toInspectionStartCents,
	toMegabyteText,
} from "./inspectionEstimates"
export {
	FINDING_TYPE_SUBJECTS,
	type FixPromptShape,
	INSPECTION_KIND_NAMES,
	INSPECTION_KINDS,
	INSPECTION_SUBJECT_NAMES,
	INSPECTION_TOP_FINDING_COUNT,
	type InspectionFindingType,
	type InspectionKindConstants,
	type InspectionSubject,
	inspectionFindingTypes,
	inspectionSubjects,
	isPerformanceControlSubject,
	performanceControlSubjects,
	toInspectionFindingSubject,
} from "./inspectionKinds"

import { z } from "zod"
import {
	daysOfWeek,
	type InspectionKind,
	inspectionKinds,
	inspectionModels,
	scheduledInspectionFrequencies,
	type Visibility,
	visibilities,
	weeksOfMonth,
} from "./enums"
import { scheduledTimePayload, timeZonePayload } from "./time"
import { displayEnum } from "./tolerantReads"

// the most Inspections a topic page read lists in the Inspection log, newest first, and the rows the log shows a page
export const INSPECTION_LOG_TITLE = "Inspection log"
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
export const INSPECTION_RESERVATION_REFUSAL =
	"Carl couldn’t reserve the inspection cost. Check your remaining Budget or your connected model’s spending limit."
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

// the response enums that a later inspection kind or rule extends
export const inspectionKindDisplay = displayEnum(inspectionKinds)
export const inspectionSubjectDisplay = displayEnum(inspectionSubjects)
export const inspectionStageDisplay = displayEnum(inspectionStages)
export const inspectionPauseReasonDisplay = displayEnum(inspectionPauseReasons)
export const inspectionFailureReasonDisplay = displayEnum(inspectionFailureReasons)
// the refusals' enums
const inspectionCreateRefusalDisplay = displayEnum(inspectionCreateRefusals)
const inspectionStartRefusalDisplay = displayEnum(inspectionStartRefusals)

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

// the module that holds every file outside the workspace members, the files at the root among them
export const ROOT_MODULE_PATH = "."

// The preview and repository reader use the same per-file limit.
export const INSPECTABLE_FILE_SIZE_LIMIT_BYTES = 200_000

// a repository module and its inspectable bytes
export const repositoryModule = z.object({ path: z.string(), inspectableBytes: z.number().int().nonnegative() })
export type RepositoryModule = z.infer<typeof repositoryModule>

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
	inspectableFileCount: z.number().int().nonnegative().optional(),
	canUseSharedReads: z.boolean().optional(),
	inspectableBytes: z.number().int().nonnegative(),
	omittedFileCount: z.number().int().nonnegative().optional(),
	estimateCents: z.number().int().positive(),
	estimateLowCents: z.number().int().nonnegative().optional(),
	estimateHighCents: z.number().int().nonnegative().optional(),
	overBudgetCents: z.number().int().positive().optional(),
	// the model of every kind but Security if the owner chooses none. absent from an api older than the field
	defaultInspectionModel: z.enum(inspectionModels).optional(),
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
	scheduledTimeZone: timeZonePayload.optional(),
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
	// the model of every kind but Security if the owner chooses none, beside a short refusal on the platform's models
	defaultInspectionModel: z.enum(inspectionModels).optional(),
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

// the request header that names the AI model a person chose for one Inspection
export const INSPECTION_MODEL_HEADER = "X-Inspection-Model"

/** A signed estimate authorizes one exact branch head, selection, AI model and read policy. */
const inspectionReadEstimate = z.object({
	baseCommitSha: z.string().nullable().optional(),
	payer: inspectionPayer,
	// the model that the estimate prices, if the person can choose one. an own key runs its owner's model
	inspectionModel: z.enum(inspectionModels).optional(),
	platformHoldCents: z.number().int().nonnegative(),
	customerHoldCents: z.number().int().nonnegative(),
	mode: z.enum(["full", "incremental"]),
	reasons: z.array(z.string()),
	commitSha: z.string(),
	estimateCents: z.number().int().positive(),
	estimateLowCents: z.number().int().nonnegative().optional(),
	estimateHighCents: z.number().int().nonnegative().optional(),
	overBudgetCents: z.number().int().positive().optional(),
	changedBytes: z.number().int().nonnegative(),
	totalBytes: z.number().int().positive(),
	ownerFull: z.boolean(),
	confirmation: z.string(),
})
export type InspectionReadPreview = z.infer<typeof inspectionReadEstimate>
export const inspectionReadPreview = inspectionReadEstimate.extend({
	fullInspection: inspectionReadEstimate.optional(),
})
export type InspectionReadPreviewResponse = z.infer<typeof inspectionReadPreview>

/** Coverage omitted from the current report. Paths stay on authorized report reads. */
export type InspectionGap = {
	reason:
		| "size"
		| "reader"
		| "static"
		| "context"
		| "subject"
		| "architecture"
		| "recheck"
		| "earlierRecheck"
		| "comparison"
		| "baseline"
		| "outage"
		| "provider"
		| "stopped"
		| "error"
		| "budget"
		| "package"
		| "guidance"
	items?: string[]
}

/** Describe coverage without exposing filenames in shared status or log reads. */
export const inspectionGapLabels: Record<InspectionGap["reason"], string> = {
	size: "Files beyond the read limit",
	reader: "Files Carl could not read",
	static: "Static checks did not finish",
	context: "Repository context unavailable",
	subject: "Areas Carl didn't finish",
	architecture: "Architecture review incomplete",
	recheck: "Some issues weren't double-checked",
	earlierRecheck: "Earlier issues awaiting verification",
	comparison: "Comparison unavailable",
	baseline: "Earlier read could not be compared",
	outage: "Model service unavailable",
	provider: "Model access or usage could not be confirmed",
	stopped: "Stopped by the owner",
	error: "Read interrupted",
	budget: "Stopped at the Budget",
	package: "Package checks incomplete",
	guidance: "Fix guidance incomplete",
}
