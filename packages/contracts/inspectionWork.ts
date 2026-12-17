// the task queues, workflow names, and workflow ids of Inspections, which the worker, its workflows, the api, and the
// Temporal client share. the workflow sandbox cannot import the Temporal client, so they live here.
// a workflow name must not change, because a workflow under way replays it by name
import type { InspectionFailureReason } from "./inspections"

// an Inspection's long activities run on its own queue, and its short writes on another, both in the main queue group
export const INSPECTION_TASK_QUEUE = "inspections"
export const INSPECTION_WRITE_TASK_QUEUE = "inspection-writes"
export const INSPECTION_WORKFLOW = "runInspectionWorkflow"
export const INSPECTION_PODCAST_EPISODE_WORKFLOW = "recordInspectionPodcastEpisodeWorkflow"

// an Inspection workflow's input: its row, and the cents its start reserved, which its Budget and its limits read
export const STOP_INSPECTION_FINDING_PASS = "stopInspectionFindingPass"
export type InspectionWorkflowInput = { inspectionId: string; reservedCents: number; scopedReads?: boolean }

// the failure type of a snapshot whose archive is past its limits, which the workflow fails the Inspection with as its
// reason
export const ARCHIVE_TOO_LARGE_FAILURE_TYPE = "archiveTooLarge" satisfies InspectionFailureReason

// an Inspection's podcast episode recording, its child workflow: the Inspection, and what the recording returns once
// its podcast episode published, with whether it started the topic video's render
export type InspectionPodcastEpisodeWorkflowInput = { inspectionId: string }
export type InspectionPodcastEpisodeResult = { podcastEpisodeId: string; isTopicVideoStarted: boolean }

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
