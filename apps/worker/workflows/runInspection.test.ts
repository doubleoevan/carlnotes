// the Inspection workflow in the Temporal test environment with stubbed activities: the stages in order, a pin that
// finds a pause, an archive past its limits, a failure that keeps the stage it reached, a finding pass that a worker's
// shutdown cut short, the recording pause's wait and its failure after a day, the topic video pause, a render that
// fails for good, an email that fails, and a field notes step that fails
import { afterAll, beforeAll, expect, test } from "bun:test"
import type { InspectionFailureReason, InspectionStage } from "@carlnotes/contracts/inspections"
import {
	ARCHIVE_TOO_LARGE_FAILURE_TYPE,
	INSPECTION_TASK_QUEUE,
	INSPECTION_WRITE_TASK_QUEUE,
} from "@carlnotes/contracts/inspectionWork"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { ApplicationFailure, Context } from "@temporalio/activity"
import type { TestWorkflowEnvironment } from "@temporalio/testing"
import type { InspectionRecordingTestActivities } from "./inspectionWorkflowTestFixtures"
import type * as inspectionActivities from "./runInspectionActivities"
import { createWorkflowTestEnvironment, runTestWorkflow } from "./workflowTestFixtures"

// the local test server with time skipping, shared by the tests in this file
let testEnvironment: TestWorkflowEnvironment
beforeAll(async () => {
	testEnvironment = await createWorkflowTestEnvironment()
}, 120_000)
afterAll(async () => {
	await testEnvironment?.teardown()
})

// the workflows file with the stub recording, and every stage of a whole Inspection in order
const WORKFLOWS_PATH = new URL("./inspectionWorkflowTestFixtures.ts", import.meta.url).pathname
const ALL_STAGES: InspectionStage[] = [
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
type InspectionTestActivities = Partial<typeof inspectionActivities> & Partial<InspectionRecordingTestActivities>

// what a run's stubs recorded: each step by name, each stage written, and each failure written
type InspectionRunRecord = { steps: string[]; stages: InspectionStage[]; failureReasons: InspectionFailureReason[] }

// the stubs of a whole Inspection that succeeds with a ready topic video, which a test replaces one by one
function toInspectionStubs(): InspectionRunRecord & {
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
function toStepRecorder(steps: string[]): <Result>(step: string, result: Result) => Result {
	return (step, result) => {
		steps.push(step)
		return result
	}
}

// run an Inspection on its two queues' workers, and return its result or its error
function runInspection(activities: InspectionTestActivities): Promise<unknown> {
	return runTestWorkflow({
		testEnvironment,
		workflowName: "runInspectionWorkflow",
		workflowArgs: [{ inspectionId: "inspection-1", reservedCents: 2000 }],
		taskQueue: INSPECTION_TASK_QUEUE,
		workers: [
			{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath: WORKFLOWS_PATH, activities },
			{ taskQueue: INSPECTION_WRITE_TASK_QUEUE, activities },
		],
	})
}

test("a whole Inspection writes every stage in order, succeeds at the publish, emails, and waits for the topic video", async () => {
	// a topic video still rendering at the first ask, and ready at the second
	const { steps, stages, failureReasons, activities } = toInspectionStubs()
	let videoAskCount = 0
	activities.readInspectionTopicVideoStatusActivity = async () => {
		steps.push("video")
		videoAskCount += 1
		return videoAskCount === 1 ? "rendering" : "ready"
	}
	const workflowResult = await runInspection(activities)

	// every stage, every step once in order, and no failure. the done stage releases the reservation
	expect(workflowResult).toBeUndefined()
	expect(stages).toEqual(ALL_STAGES)
	expect(steps).toEqual([
		"pin",
		"snapshot",
		"context",
		"find",
		"recheck",
		"compare",
		"fieldNotes",
		"findingTitles",
		"ask",
		"record",
		"succeed",
		"email",
		"video",
		"video",
	])
	expect(failureReasons).toEqual([])
}, 60_000)

test("a pin that finds a pause ends the workflow with nothing after it", async () => {
	const { steps, stages, failureReasons, recordStep, activities } = toInspectionStubs()
	activities.pinInspectionCommitActivity = async () => recordStep("pin", "paused")
	const workflowResult = await runInspection(activities)

	// the pin ended the Inspection itself, so the workflow writes no failure of its own
	expect(workflowResult).toBeUndefined()
	expect(stages).toEqual(["pinning"])
	expect(steps).toEqual(["pin"])
	expect(failureReasons).toEqual([])
}, 60_000)

test("an archive past its limits fails the Inspection once with its reason", async () => {
	let snapshotAttemptCount = 0
	const { stages, failureReasons, activities } = toInspectionStubs()
	activities.storeInspectionSnapshotActivity = async () => {
		snapshotAttemptCount += 1
		throw ApplicationFailure.create({ message: "too large", type: ARCHIVE_TOO_LARGE_FAILURE_TYPE, nonRetryable: true })
	}
	const workflowResult = await runInspection(activities)

	// one attempt, the stage it reached, and the reason
	expect(workflowResult).toBeInstanceOf(Error)
	expect(snapshotAttemptCount).toBe(1)
	expect(stages).toEqual(["pinning", "snapshotting"])
	expect(failureReasons).toEqual(["archiveTooLarge"])
}, 60_000)

test("a failed comparison keeps its stage, never succeeds, and fails the workflow", async () => {
	let compareAttemptCount = 0
	const { steps, stages, failureReasons, activities } = toInspectionStubs()
	activities.compareInspectionFindingsActivity = async () => {
		compareAttemptCount += 1
		throw new Error("the database went away")
	}
	const workflowResult = await runInspection(activities)

	// three attempts, the comparing stage kept, no success, so the inspected commit is left alone
	expect(workflowResult).toBeInstanceOf(Error)
	expect(compareAttemptCount).toBe(3)
	expect(stages.at(-1)).toBe("comparing")
	expect(steps).not.toContain("succeed")
	expect(failureReasons).toEqual(["error"])
}, 60_000)

test("a finding pass that a worker's shutdown cut short runs again without failing the Inspection", async () => {
	// the first run meets a shutdown on its first attempt, and the second run finishes
	let findRunCount = 0
	const { stages, failureReasons, activities } = toInspectionStubs()
	activities.findInspectionFindingsActivity = async () => {
		findRunCount += 1
		if (findRunCount === 1) {
			throw ApplicationFailure.create({
				message: "the worker shut down during the finding pass",
				type: WORKER_SHUTDOWN_FAILURE_TYPE,
				nonRetryable: true,
				details: [Context.current().info.attempt],
			})
		}
		return "finished"
	}
	const workflowResult = await runInspection(activities)

	// two runs, every stage, and no failure
	expect(workflowResult).toBeUndefined()
	expect(findRunCount).toBe(2)
	expect(stages).toEqual(ALL_STAGES)
	expect(failureReasons).toEqual([])
}, 60_000)

test("a recording pause that goes off within a day holds the recording until then", async () => {
	// the pause is on at the first two asks
	let pauseAskCount = 0
	const { steps, failureReasons, activities } = toInspectionStubs()
	activities.askInspectionRecordingPauseActivity = async () => {
		steps.push("ask")
		pauseAskCount += 1
		return pauseAskCount <= 2
	}
	const workflowResult = await runInspection(activities)

	// three asks, then the recording
	expect(workflowResult).toBeUndefined()
	expect(steps.filter((step) => step === "ask")).toHaveLength(3)
	expect(steps.indexOf("record")).toBeGreaterThan(steps.lastIndexOf("ask"))
	expect(failureReasons).toEqual([])
}, 60_000)

test("a recording pause still on after a day fails the Inspection with recordingPaused and keeps its findings", async () => {
	const { steps, stages, failureReasons, recordStep, activities } = toInspectionStubs()
	activities.askInspectionRecordingPauseActivity = async () => recordStep("ask", true)
	const workflowResult = await runInspection(activities)

	// an ask at the start and after each of the 96 waits of 15 minutes, no recording, and the recording stage kept
	expect(workflowResult).toBeUndefined()
	expect(steps.filter((step) => step === "ask")).toHaveLength(97)
	expect(steps).toContain("compare")
	expect(steps).not.toContain("record")
	expect(stages.at(-1)).toBe("recording")
	expect(failureReasons).toEqual(["recordingPaused"])
}, 60_000)

test("a topic video pause at the publish leaves the Inspection succeeded with no wait for a topic video", async () => {
	const { steps, stages, failureReasons, recordStep, activities } = toInspectionStubs()
	activities.recordInspectionPodcastEpisodeTestActivity = async () =>
		recordStep("record", { podcastEpisodeId: "episode-1", isTopicVideoStarted: false })
	const workflowResult = await runInspection(activities)

	// the success and the email, no topic video read, and the done stage
	expect(workflowResult).toBeUndefined()
	expect(steps).toContain("succeed")
	expect(steps).toContain("email")
	expect(steps).not.toContain("video")
	expect(stages).toEqual(ALL_STAGES)
	expect(failureReasons).toEqual([])
}, 60_000)

test("a topic video that fails for good ends the rendering stage and leaves the Inspection succeeded", async () => {
	const { steps, stages, failureReasons, recordStep, activities } = toInspectionStubs()
	activities.readInspectionTopicVideoStatusActivity = async () => recordStep("video", "failed")
	const workflowResult = await runInspection(activities)

	// one read, the done stage, and no failure written
	expect(workflowResult).toBeUndefined()
	expect(steps.filter((step) => step === "video")).toHaveLength(1)
	expect(stages).toEqual(ALL_STAGES)
	expect(failureReasons).toEqual([])
}, 60_000)

test("an email that fails every attempt leaves the Inspection succeeded and goes on to the topic video", async () => {
	const { steps, stages, failureReasons, activities } = toInspectionStubs()
	activities.sendInspectionEmailActivity = async () => {
		throw new Error("Resend is down")
	}
	const workflowResult = await runInspection(activities)

	// the success, the topic video, the done stage, and no failure written
	expect(workflowResult).toBeUndefined()
	expect(steps).toContain("succeed")
	expect(steps).toContain("video")
	expect(stages).toEqual(ALL_STAGES)
	expect(failureReasons).toEqual([])
}, 60_000)

test("field notes and finding titles steps that fail every attempt leave the Inspection going on to its recording and success", async () => {
	// the field notes step throws on every attempt
	const { steps, stages, failureReasons, activities } = toInspectionStubs()
	let fieldNotesAttemptCount = 0
	activities.updateInspectionFieldNotesActivity = async () => {
		fieldNotesAttemptCount += 1
		throw new Error("the model is down")
	}

	// so does the finding titles step
	let findingTitlesAttemptCount = 0
	activities.writeInspectionFindingTitlesActivity = async () => {
		findingTitlesAttemptCount += 1
		throw new Error("the model is down")
	}
	const workflowResult = await runInspection(activities)

	// every attempt of each made, then the recording, the success, every stage, and no failure written
	expect(workflowResult).toBeUndefined()
	expect([fieldNotesAttemptCount, findingTitlesAttemptCount]).toEqual([3, 3])
	expect(steps).toContain("record")
	expect(steps).toContain("succeed")
	expect(stages).toEqual(ALL_STAGES)
	expect(failureReasons).toEqual([])
}, 60_000)
