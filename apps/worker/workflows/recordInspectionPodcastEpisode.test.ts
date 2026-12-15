// the inspection podcast episode's recording in the Temporal test environment with stubbed activities: a scheduled
// Inspection's chapters record on the scheduled chapter queue and a manual one's on the recording queue, the encode runs
// on its own queue with the chapters' titles, the publish gets the highlights, the topic video pause starts no topic
// video, and a chapter whose speech fails for good or a failed script fails the podcast episode
import { afterAll, beforeAll, expect, test } from "bun:test"
import { INSPECTION_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import {
	PODCAST_EPISODE_ENCODE_TASK_QUEUE,
	PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_TASK_QUEUE,
} from "@carlnotes/contracts/podcastEpisodeWork"
import type { SpeechTier } from "@carlnotes/models/budget"
import type { PublishInspectionPodcastEpisodeOptions } from "@carlnotes/pipeline/inspections/publishInspectionPodcastEpisode"
import type { InspectionFindingHighlight } from "@carlnotes/pipeline/topicVideo/inspectionVisuals"
import { ApplicationFailure, Context } from "@temporalio/activity"
import type { TestWorkflowEnvironment } from "@temporalio/testing"
import { APICallError } from "ai"
import { withNonRetryableScriptFailures } from "../nonRetryableScriptFailures"
import type * as recordActivities from "./recordPodcastEpisodeActivities"
import { createWorkflowTestEnvironment, runTestWorkflow } from "./workflowTestFixtures"

// the local test server with time skipping, shared by the tests in this file
let testEnvironment: TestWorkflowEnvironment
beforeAll(async () => {
	testEnvironment = await createWorkflowTestEnvironment()
}, 120_000)
afterAll(async () => {
	await testEnvironment?.teardown()
})

// the recording's workflows file, run on the Inspection's queue
const WORKFLOWS_PATH = new URL("./recordInspectionPodcastEpisode.ts", import.meta.url).pathname

// the titles of the three finding chapters
const CHAPTER_TITLES = ["The orders loop", "Every search sorts everything", "The cart reads every row"]

// a finding chapter's highlight that the saved script returns
const FINDING_HIGHLIGHT: InspectionFindingHighlight = { nodeNames: ["Order API"], edges: [], motion: "repeat" }

// what a run's stubs recorded: each step with the queue it ran on, the encode's mix, the publish's input, and the
// failure written
type RecordingRunRecord = {
	steps: string[]
	inspectionMixes: unknown[]
	publishInputs: PublishInspectionPodcastEpisodeOptions[]
	failureReasons: string[]
}

// the stubs of a recording of three chapters at a speech tier, which a test replaces one by one
function toRecordingStubs(speechTier: SpeechTier): RecordingRunRecord & {
	activities: Partial<typeof recordActivities>
} {
	// each step's name with the queue its activity ran on
	const record: RecordingRunRecord = { steps: [], inspectionMixes: [], publishInputs: [], failureReasons: [] }
	const recordStep = (step: string): void => {
		record.steps.push(`${step}@${Context.current().info.taskQueue}`)
	}
	const activities: Partial<typeof recordActivities> = {
		// the plan, the outline of three chapters, each chapter, and the saved script
		planInspectionPodcastEpisode: async () => {
			recordStep("plan")
			return {
				podcastEpisodeId: "episode-1",
				topicId: "topic-1",
				billedUserId: "owner-1",
				speechTier,
				plan: {} as never,
			}
		},
		outlineInspectionPodcastEpisode: async () => {
			recordStep("outline")
			return { title: "Orders", description: "", chapterTitles: CHAPTER_TITLES }
		},
		writeInspectionPodcastEpisodeChapter: async () => {
			recordStep("chapter")
			return {} as never
		},
		saveInspectionPodcastEpisodeScript: async () => {
			recordStep("save")
			return { chapterTitles: CHAPTER_TITLES, findingHighlights: { "finding-1": FINDING_HIGHLIGHT } }
		},

		// each chapter's speech, the encode, and the publish
		recordPodcastEpisodeChapter: async ({ position }) => {
			recordStep(`speech ${position} ${speechTier}`)
			return { position, chapterKey: "", byteSize: 0, attemptCount: 1 }
		},
		encodePodcastEpisode: async (_podcastEpisodeId, _recordedChapters, inspectionMix) => {
			recordStep("encode")
			record.inspectionMixes.push(inspectionMix)
			return {} as never
		},
		publishInspectionPodcastEpisode: async (publishInput) => {
			recordStep("publish")
			record.publishInputs.push(publishInput)
			return "published"
		},

		// the failure, the image, and the topic video pause
		failPodcastEpisode: async ({ reason }) => {
			record.failureReasons.push(reason)
		},
		drawPodcastEpisodeImageActivity: async () => recordStep("image"),
		selectNewTopicVideoRenderVersion: async () => {
			recordStep("video")
			return false
		},
	}
	return { ...record, activities }
}

// run a recording on the Inspection's queue while a worker polls each podcast episode queue
function runRecording(activities: Partial<typeof recordActivities>): Promise<unknown> {
	return runTestWorkflow({
		testEnvironment,
		workflowName: "recordInspectionPodcastEpisodeWorkflow",
		workflowArgs: [{ inspectionId: "inspection-1" }],
		taskQueue: INSPECTION_TASK_QUEUE,
		workers: [
			{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath: WORKFLOWS_PATH },
			{ taskQueue: PODCAST_EPISODE_TASK_QUEUE, activities },
			{ taskQueue: PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE, activities },
			{ taskQueue: PODCAST_EPISODE_ENCODE_TASK_QUEUE, activities },
		],
	})
}

test("a scheduled Inspection's chapters record on the flex tier on the scheduled chapter queue", async () => {
	// the podcast episode with the topic video pause on
	const { steps, inspectionMixes, publishInputs, failureReasons, activities } = toRecordingStubs("flex")
	const recordingResult = await runRecording(activities)
	expect(recordingResult).toEqual({ podcastEpisodeId: "episode-1", isTopicVideoStarted: false })

	// the script on the recording queue, the chapters on the scheduled chapter queue, and the encode on its own
	expect(steps.toSorted()).toEqual(
		[
			`plan@${PODCAST_EPISODE_TASK_QUEUE}`,
			`outline@${PODCAST_EPISODE_TASK_QUEUE}`,
			...Array.from({ length: 3 }, () => `chapter@${PODCAST_EPISODE_TASK_QUEUE}`),
			`save@${PODCAST_EPISODE_TASK_QUEUE}`,
			...[0, 1, 2].map((position) => `speech ${position} flex@${PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE}`),
			`encode@${PODCAST_EPISODE_ENCODE_TASK_QUEUE}`,
			`publish@${PODCAST_EPISODE_TASK_QUEUE}`,
			`image@${PODCAST_EPISODE_TASK_QUEUE}`,
			`video@${PODCAST_EPISODE_TASK_QUEUE}`,
		].toSorted(),
	)

	// the encode's markers name every chapter, and the publish gets the highlights and the tier
	expect(inspectionMixes).toEqual([{ chapterTitles: CHAPTER_TITLES }])
	expect(publishInputs[0]).toMatchObject({
		inspectionId: "inspection-1",
		findingHighlights: { "finding-1": FINDING_HIGHLIGHT },
		speechTier: "flex",
		recordedChapterPositions: [0, 1, 2],
	})
	expect(failureReasons).toEqual([])
}, 60_000)

test("a manual Inspection's chapters record on the standard tier on the recording queue", async () => {
	const { steps, failureReasons, activities } = toRecordingStubs("standard")
	await runRecording(activities)
	expect(steps).toContain(`speech 0 standard@${PODCAST_EPISODE_TASK_QUEUE}`)
	expect(steps).toContain(`speech 2 standard@${PODCAST_EPISODE_TASK_QUEUE}`)
	expect(failureReasons).toEqual([])
}, 60_000)

test("a chapter whose speech fails for good fails the podcast episode, because no finding chapter is left out", async () => {
	// the second chapter's speech fails for good
	const { steps, failureReasons, activities } = toRecordingStubs("standard")
	const recordChapter = activities.recordPodcastEpisodeChapter
	activities.recordPodcastEpisodeChapter = async (recordOptions) => {
		if (recordOptions.position === 1) {
			throw ApplicationFailure.create({ message: "speech refused", type: "SpeechFailed", nonRetryable: true })
		}
		return recordChapter?.(recordOptions) as never
	}

	// the recording, which writes the failure, encodes nothing, publishes nothing, and fails
	const recordingResult = await runRecording(activities)
	expect(recordingResult).toBeInstanceOf(Error)
	expect(failureReasons).toHaveLength(1)
	expect(steps.some((step) => step.startsWith("encode") || step.startsWith("publish"))).toBe(false)
}, 60_000)

test("a chapter call the provider refuses with a 400 fails the podcast episode once, with no retry", async () => {
	// every chapter call is refused as invalid, through the activities' own failure wrapper
	const { steps, failureReasons, activities } = toRecordingStubs("standard")
	activities.writeInspectionPodcastEpisodeChapter = () =>
		withNonRetryableScriptFailures(async () => {
			steps.push("chapter")
			throw new APICallError({
				message: "Invalid schema for response_format",
				url: "http://litellm.test/v1/chat/completions",
				requestBodyValues: {},
				statusCode: 400,
			})
		})
	const recordingResult = await runRecording(activities)

	// each chapter is called once, the failure is written once, and nothing is recorded or published
	expect(recordingResult).toBeInstanceOf(Error)
	expect(steps.filter((step) => step === "chapter")).toHaveLength(CHAPTER_TITLES.length)
	expect(failureReasons).toHaveLength(1)
	expect(steps.some((step) => step.startsWith("speech") || step.startsWith("publish"))).toBe(false)
}, 60_000)

test("a script rejected on every draft fails the podcast episode and the recording", async () => {
	// the outline fails for good
	const { steps, failureReasons, activities } = toRecordingStubs("standard")
	activities.outlineInspectionPodcastEpisode = async () => {
		throw ApplicationFailure.create({ message: "rejected", type: "RejectedScript", nonRetryable: true })
	}
	const recordingResult = await runRecording(activities)

	// the failure is written, nothing is recorded or published, and the workflow fails
	expect(recordingResult).toBeInstanceOf(Error)
	expect(failureReasons).toHaveLength(1)
	expect(steps.some((step) => step.startsWith("speech") || step.startsWith("publish"))).toBe(false)
}, 60_000)
