// the task queues, workflow names, and workflow ids of Inspections, which the worker, its workflows, the api, and the
// Temporal client share. the workflow sandbox cannot import the Temporal client, so they live here.
// a workflow name must not change, because a workflow under way replays it by name
import type { ReleasedInspectionModel } from "./enums"
import type { InspectionFailureReason } from "./inspections"

// an Inspection's long activities run on its own queue, and its short writes on another, both in the main queue group
export const INSPECTION_TASK_QUEUE = "inspections"
export const INSPECTION_ENRICHMENT_TASK_QUEUE = "inspection-enrichment"
export const INSPECTION_WRITE_TASK_QUEUE = "inspection-writes"

// Reserve separate capacity for small and large previews.
export const INSPECTION_LARGE_PREVIEW_TASK_QUEUE = "inspection-large-previews"
export const INSPECTION_READ_PREVIEW_TASK_QUEUE = "inspection-previews"
export const INSPECTION_WORKFLOW = "runInspectionWorkflow"
export const INSPECTION_PODCAST_EPISODE_WORKFLOW = "recordInspectionPodcastEpisodeWorkflow"
export const INSPECTION_READ_PREVIEW_WORKFLOW = "previewInspectionReadWorkflow"

// Preserve the signal names in existing Temporal histories.
export const INSPECTION_TOPIC_VIDEO_SETTLED = "inspectionFilmSettled"
export const STOP_INSPECTION_FINDING_PASS = "stopInspectionFindingPass"
export type InspectionWorkflowInput = {
	inspectionId: string
	reservedCents: number
	scopedReads?: boolean
	useEnrichmentQueue?: boolean
	useRecordingQueues?: boolean
}

// the failure type of a snapshot whose archive is past its limits, which the workflow fails the Inspection with as its
// reason
export const ARCHIVE_TOO_LARGE_FAILURE_TYPE = "archiveTooLarge" satisfies InspectionFailureReason

// an Inspection's podcast episode recording, its child workflow: the Inspection, and what the recording returns once
// its podcast episode published, with whether it started the topic video's render
export type InspectionPodcastEpisodeWorkflowInput = {
	inspectionId: string
	fromStoredReport?: boolean
	interim?: boolean
	replaceInterim?: boolean
	useRecordingQueues?: boolean
}
export type InspectionPodcastEpisodeResult = { podcastEpisodeId: string; isTopicVideoStarted: boolean }

// the recipient as the coming owner of an offered Topic. the read preview uses their plan or provider key
// githubGrantId is their GitHub access to the repository, or null for a public repository that they haven't connected
export type NextInspectionOwner = { userId: string; githubGrantId: string | null }

// a read preview workflow's input. userId is null for the sweep, and the two full flags say which quotes to estimate
// chosenInspectionModel is the model that the person chose for this read, in place of the Topic's saved model
// isSmallSelection is true if the selection fits the read preview queue. nextOwner is a Transfer Offer's recipient
export type InspectionReadPreviewInput = {
	topicId: string
	userId: string | null
	ownerFull: boolean
	includeFullInspection: boolean
	chosenInspectionModel?: ReleasedInspectionModel
	isSmallSelection?: boolean
	useLargePreviewQueue?: boolean
	previewKey?: string
	draft?: { inspectionModel: ReleasedInspectionModel; encryptedModulePaths: string }
	nextOwner?: NextInspectionOwner
}

/**
 * Returns the workflow id of an Inspection, which a restart of its row starts again under.
 */
export function toInspectionWorkflowId(inspectionId: string): string {
	return `inspection-${inspectionId}`
}

/**
 * Returns the workflow id of an Inspection's podcast episode recording.
 */
export function toInspectionPodcastEpisodeWorkflowId(inspectionId: string): string {
	return `inspection-podcast-episode-${inspectionId}`
}

/**
 * Returns a read preview's workflow id. A repeated request for a Topic, user and options joins the preview under way.
 */
export function toInspectionReadPreviewWorkflowId({
	topicId,
	userId,
	ownerFull,
	includeFullInspection,
	previewKey,
}: InspectionReadPreviewInput): string {
	const quotedReads = `${ownerFull ? "full" : "next"}-${includeFullInspection ? "both" : "one"}`
	return `inspection-read-preview-${topicId}-${userId ?? "scheduled"}-${quotedReads}${previewKey ? `-${previewKey}` : ""}`
}
