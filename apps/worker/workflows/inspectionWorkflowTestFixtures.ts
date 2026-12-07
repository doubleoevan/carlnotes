// the workflows file that the Inspection workflow's tests run on: the Inspection's workflow, and a podcast episode
// recording under the child's name that returns what its one test activity returns
import type {
	InspectionPodcastEpisodeResult,
	InspectionPodcastEpisodeWorkflowInput,
} from "@carlnotes/contracts/inspectionWork"
import { proxyActivities } from "@temporalio/workflow"

export { runInspectionWorkflow } from "./runInspection"

// the recording's one activity, which each test gives
export type InspectionRecordingTestActivities = {
	recordInspectionPodcastEpisodeTestActivity: (
		input: InspectionPodcastEpisodeWorkflowInput,
	) => Promise<InspectionPodcastEpisodeResult>
}
const { recordInspectionPodcastEpisodeTestActivity } = proxyActivities<InspectionRecordingTestActivities>({
	startToCloseTimeout: "1 minute",
	retry: { maximumAttempts: 1 },
})

/**
 * Records the Inspection's podcast episode as the test's activity says.
 */
export function recordInspectionPodcastEpisodeWorkflow(
	input: InspectionPodcastEpisodeWorkflowInput,
): Promise<InspectionPodcastEpisodeResult> {
	return recordInspectionPodcastEpisodeTestActivity(input)
}
