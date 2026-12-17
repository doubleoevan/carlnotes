import { afterAll, beforeAll } from "bun:test"
import type { InspectionFailureReason, InspectionStage } from "@carlnotes/contracts/inspections"
import { INSPECTION_TASK_QUEUE, INSPECTION_WRITE_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import type { TestWorkflowEnvironment } from "@temporalio/testing"
import type { InspectionRecordingTestActivities } from "./inspectionWorkflowTestFixtures"
import type * as inspectionActivities from "./runInspectionActivities"
import { createWorkflowTestEnvironment, runTestWorkflow } from "./workflowTestFixtures"

// the workflows file with the stub recording, and every stage of a whole Inspection in order
export const WORKFLOWS_PATH = new URL("./inspectionWorkflowTestFixtures.ts", import.meta.url).pathname
export const ALL_STAGES: InspectionStage[] = [
	"pinning",
	"snapshotting",
	"reading",
	"finding",
	"comparing",
	"recording",
	"rendering",
	"done",
]

// every activity a test may give, the recording's among them
export type InspectionTestActivities = Partial<typeof inspectionActivities> & Partial<InspectionRecordingTestActivities>

// what a run's stubs recorded: each step by name, each stage written, and each failure written
type InspectionRunRecord = { steps: string[]; stages: InspectionStage[]; failureReasons: InspectionFailureReason[] }

// the stubs of a whole Inspection that succeeds with a ready topic video, which a test replaces one by one
export function toInspectionStubs(): InspectionRunRecord & {
	recordStep: ReturnType<typeof toStepRecorder>
	activities: InspectionTestActivities
} {
	const record: InspectionRunRecord = { steps: [], stages: [], failureReasons: [] }
	const recordStep = toStepRecorder(record.steps)
	const activities: InspectionTestActivities = {
		// the stage writes and the failure are recorded apart from the steps
		writeInspectionStageActivity: async ({ stage }) => {
			record.stages.push(stage)
		},
		failInspectionActivity: async ({ failureReason }) => {
			record.failureReasons.push(failureReason)
		},

		// the opening steps and the finding work
		pinInspectionCommitActivity: async () => recordStep("pin", "pinned"),
		storeInspectionSnapshotActivity: async () => void record.steps.push("snapshot"),
		readInspectionContextActivity: async () => recordStep("context", { releases: [], pages: [], costDollars: 0 }),
		findInspectionFindingsActivity: async () => recordStep("find", "finished"),
		recheckInspectionFindingsActivity: async () => void record.steps.push("recheck"),
		compareInspectionFindingsActivity: async () =>
			recordStep("compare", { newCount: 1, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 }),
		publishInspectionFallbackActivity: async () => recordStep("fallback", true),
		updateInspectionFieldNotesActivity: async () => void record.steps.push("fieldNotes"),
		writeInspectionFindingTitlesActivity: async () => void record.steps.push("findingTitles"),
		rankInspectionFindingsActivity: async () => {},

		// the recording, the success, the email, and the topic video
		askInspectionRecordingPauseActivity: async () => recordStep("ask", false),
		recordInspectionPodcastEpisodeTestActivity: async () =>
			recordStep("record", { podcastEpisodeId: "episode-1", isTopicVideoStarted: true }),
		succeedInspectionActivity: async () => void record.steps.push("succeed"),
		sendInspectionEmailActivity: async () => void record.steps.push("email"),
		readInspectionTopicVideoStatusActivity: async () => recordStep("video", "ready"),
	}
	return { ...record, recordStep, activities }
}

// a step recorder: it records the step by name and returns the result the stub returns
function toStepRecorder(steps: string[]): <Result>(step: string, stepResult: Result) => Result {
	return (step, stepResult) => {
		steps.push(step)
		return stepResult
	}
}

/** Give each suite one server with a fresh timer and two task queues. */
export function setUpInspectionWorkflowTests(): {
	environment: () => TestWorkflowEnvironment
	runInspection: (activities: InspectionTestActivities, scopedReads?: boolean) => Promise<unknown>
} {
	// the local test server with time skipping, shared by the tests in this file
	let testEnvironment: TestWorkflowEnvironment
	beforeAll(async () => {
		testEnvironment = await createWorkflowTestEnvironment()
	}, 120_000)
	afterAll(async () => {
		await testEnvironment?.teardown()
	})

	// run an Inspection on its two queues' workers, and return its result or its error
	function runInspection(activities: InspectionTestActivities, scopedReads = false): Promise<unknown> {
		return runTestWorkflow({
			testEnvironment,
			workflowName: "runInspectionWorkflow",
			workflowArgs: [{ inspectionId: "inspection-1", reservedCents: 2000, ...(scopedReads ? { scopedReads } : {}) }],
			taskQueue: INSPECTION_TASK_QUEUE,
			workers: [
				{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath: WORKFLOWS_PATH, activities },
				{ taskQueue: INSPECTION_WRITE_TASK_QUEUE, activities },
			],
		})
	}

	return { environment: () => testEnvironment, runInspection }
}
