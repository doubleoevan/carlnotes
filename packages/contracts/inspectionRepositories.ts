// the Inspection Repository: its line on an inspection Topic's page, an editor's module picker with its save and Check
// again, and the GitHub App's installed repositories an owner picks from

import { z } from "zod"
import { inspectionModels, weeksOfMonth } from "./enums"
import {
	inspectionFailureReasonDisplay,
	inspectionPauseReasonDisplay,
	inspectionStatuses,
	repositoryModule,
} from "./inspections"
import { displayEnum } from "./tolerantReads"

// an inspection Topic's repository line on its page: its Inspection Repository, and its last Inspection's commit and
// status, both null before its first Inspection pins a commit. the pause reason and the last Inspection's failure
// reason are set for whoever may edit the Topic alone
export const inspectionReadFields = {
	readMode: z.enum(["full", "incremental"]).optional(),
	baseCommitSha: z.string().nullable().optional(),
	readReasons: z.array(z.string()).nullable().optional(),
	isProviderPaused: z.boolean().optional(),
}
export const inspectionRepositoryLine = z.object({
	accessChange: z.enum(["moved", "removed"]).optional(),
	isVisibilityLocked: z.boolean().optional(),
	isPrivateRepository: z.boolean().optional(),
	...inspectionReadFields,
	frequency: z.enum(["weekly", "monthly", "push"]).optional(),
	// whether an editor may pick Weekly, and On push, which Enterprise Scale with the GitHub App allows
	canScheduleWeekly: z.boolean().optional(),
	canStartOnPush: z.boolean().optional(),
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
	isWaitingForRead: z.boolean().optional(),
	mediaStage: z.enum(["recording", "rendering"]).optional(),
	pauseReason: inspectionPauseReasonDisplay.nullable(),
	failureReason: inspectionFailureReasonDisplay.nullable(),
})
export type InspectionRepositoryLineData = z.infer<typeof inspectionRepositoryLine>

// why an editor's read of an Inspection Repository's modules or a save of its module paths is rejected: the repository reads
// as archived or unavailable, a picked path names no detected module, or what is picked is over the limit
const inspectionRepositoryModulesRefusals = [
	"archived",
	"unavailable",
	"unknownModulePath",
	"overSizeLimit",
	"overTreeLimit",
] as const
export type InspectionRepositoryModulesRefusal = (typeof inspectionRepositoryModulesRefusals)[number]

// the module picker's rejection enum
const inspectionRepositoryModulesRefusalDisplay = displayEnum(inspectionRepositoryModulesRefusals)

// one of a Topic's latest succeeded Inspections: its total cost in dollars, with its podcast episode and topic video,
// and the measured size it read
const succeededInspectionCost = z.object({
	estimatedCents: z.number().positive().nullish(),
	actualCents: z.number().nonnegative().optional(),
	finderDollars: z.number().nonnegative().optional(),
	subjectBytes: z.record(z.string(), z.number().nonnegative()).optional(),
	subjectDollars: z.record(z.string(), z.number().nonnegative()).optional(),
	totalCostDollars: z.number().nonnegative(),
	inspectableBytes: z.number().int().nonnegative(),
})
export type SucceededInspectionCost = z.infer<typeof succeededInspectionCost>

// the picker of an Inspection Repository: its modules with their sizes at the default branch's commit, the module paths it
// picks, null for the whole repository, the measured size of what is picked, and the Topic's latest succeeded
// Inspections, which scale its estimate. absent from an api older than the field
export const inspectionRepositoryModulesResponse = z.object({
	inspectionModel: z.enum(inspectionModels).optional(),
	canEditInspectionModel: z.boolean().optional(),
	canUseSharedReads: z.boolean().optional(),
	inspectableFileCount: z.number().int().nonnegative().optional(),
	// the model of every kind but Security if the owner chooses none, which writes the podcast episode script
	defaultInspectionModel: z.enum(inspectionModels).optional(),
	modules: z.array(repositoryModule),
	modulePaths: z.array(z.string()).nullable(),
	inspectableBytes: z.number().int().nonnegative(),
	omittedFileCount: z.number().int().nonnegative().optional(),
	succeededInspectionCosts: z.array(succeededInspectionCost).optional(),
})
export type InspectionRepositoryModulesResponse = z.infer<typeof inspectionRepositoryModulesResponse>

// Omit paths on a model-only save. An empty array selects the whole repository.
export const inspectionRepositoryModulePathsPayload = z
	.object({
		modulePaths: z.array(z.string().min(1)).max(200).optional(),
		inspectionModel: z.enum(inspectionModels).optional(),
	})
	.refine(({ modulePaths, inspectionModel }) => modulePaths !== undefined || inspectionModel !== undefined)

export const inspectionSelectionPayload = z.object({
	inspectionModel: z.enum(inspectionModels),
	modulePaths: z.array(z.string().min(1).max(4096)).max(200),
})
export type InspectionSelection = z.infer<typeof inspectionSelectionPayload>

// A draft price has no confirmation and cannot start a read.
export const inspectionSelectionEstimate = z.object({
	estimateCents: z.number().int().positive(),
	estimateLowCents: z.number().int().nonnegative().optional(),
	estimateHighCents: z.number().int().nonnegative().optional(),
})

// a saved pick: the stored module paths, the measured size, and the pause that remains, if any
export const inspectionRepositoryModulePathsResponse = z.object({
	omittedFileCount: z.number().int().nonnegative().optional(),
	modulePaths: z.array(z.string()).nullable(),
	inspectableBytes: z.number().int().nonnegative(),
	pauseReason: inspectionPauseReasonDisplay.nullable(),
})
export type InspectionRepositoryModulePathsResponse = z.infer<typeof inspectionRepositoryModulePathsResponse>

// a rejected read or save of the modules, and, for a pick over the limit, every module with its size and the measured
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

// the GitHub App's installed repositories an owner picks from
export const repositoryPickerQuery = z.object({
	cursor: z
		.string()
		.regex(/^[1-9][0-9]{0,15}$/)
		.refine((value) => Number.isSafeInteger(Number(value)))
		.optional(),
})
export const repositoryPicker = z.object({
	nextCursor: z.string().nullish(),
	repositories: z.array(z.object({ id: z.uuid(), fullName: z.string(), isPrivate: z.boolean() })),
})
