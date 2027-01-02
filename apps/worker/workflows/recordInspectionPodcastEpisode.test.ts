// the inspection podcast episode's recording in the Temporal test environment with stubbed activities: a scheduled
// Inspection's chapters record on the scheduled chapter queue and a manual one's on the recording queue, the encode runs
// on its own queue with the chapters' titles, the publish gets the highlights, the topic video pause starts no topic
// video, and a failed script leaves a playable interim
import { afterAll, beforeAll, expect, test } from "bun:test"
import { INSPECTION_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import {
	PODCAST_EPISODE_ENCODE_TASK_QUEUE,
	PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_STANDARD_CHAPTER_TASK_QUEUE,
	PODCAST_EPISODE_TASK_QUEUE,
	PODCAST_EPISODE_WRITE_TASK_QUEUE,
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
const INTERIM_CHAPTER_TITLES = ["Orders never expire"]
const REPLACEMENT = { fromStoredReport: true, replaceInterim: true }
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
	activities: { -readonly [K in keyof typeof recordActivities]?: (typeof recordActivities)[K] }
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
function runRecording(
	activities: Partial<typeof recordActivities>,
	options: {
		useRecordingQueues?: boolean
		interim?: boolean
		replaceInterim?: boolean
		fromStoredReport?: boolean
	} = {},
): Promise<unknown> {
	return runTestWorkflow({
		testEnvironment,
		workflowName: "recordInspectionPodcastEpisodeWorkflow",
		workflowArgs: [{ inspectionId: "inspection-1", ...options }],
		taskQueue: INSPECTION_TASK_QUEUE,
		workers: [
			{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath: WORKFLOWS_PATH },
			{ taskQueue: PODCAST_EPISODE_TASK_QUEUE, activities },
			{ taskQueue: PODCAST_EPISODE_SCHEDULED_CHAPTER_TASK_QUEUE, activities },
			{ taskQueue: PODCAST_EPISODE_ENCODE_TASK_QUEUE, activities },
			{ taskQueue: PODCAST_EPISODE_STANDARD_CHAPTER_TASK_QUEUE, activities },
			{ taskQueue: PODCAST_EPISODE_WRITE_TASK_QUEUE, activities },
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

test("isolate a new interim recording's speech and short writes from the script", async () => {
	// Verify each write and speech call reaches its own queue.
	const { steps, activities } = toRecordingStubs("standard")
	await runRecording(activities, { interim: true, useRecordingQueues: true })
	expect(steps.filter((step) => step.endsWith("@episode-writes"))).toEqual(
		["plan", "save", "publish", "video"].map((step) => `${step}@episode-writes`),
	)
	expect(steps.filter((step) => step.endsWith("@episode-standard-chapters"))).toHaveLength(3)
	expect(steps).toContain("outline@episode-recordings")
}, 60_000)

test("try the script route even when the read provider is down", async () => {
	// Verify that a stored interim still tries the script writer.
	const { activities, steps } = toRecordingStubs("standard")
	const result = await runRecording(activities, { interim: true, fromStoredReport: true })
	expect(result).toMatchObject({ podcastEpisodeId: "episode-1" })
	expect(steps).toContain(`outline@${PODCAST_EPISODE_TASK_QUEUE}`)
})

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

test("a script without a chapter fails the podcast episode and ends its workflow", async () => {
	const { steps, failureReasons, activities } = toRecordingStubs("standard")
	activities.saveInspectionPodcastEpisodeScript = async () => ({ chapterTitles: [], findingHighlights: {} })

	// the recording writes the failure once, publishes nothing, and ends
	const recordingResult = await runRecording(activities)
	expect(recordingResult).toBeInstanceOf(Error)
	expect(failureReasons).toEqual(["podcast episode episode-1 has no chapter to record"])
	expect(steps.some((step) => step.startsWith("publish"))).toBe(false)
}, 60_000)

test("a chapter refused on both script routes publishes only an interim", async () => {
	// every chapter call is refused as invalid, through the activities' own failure wrapper
	const { steps, failureReasons, activities, inspectionMixes } = toRecordingStubs("standard")
	activities.narrateStoredInspection = async () => ({
		pendingScript: true,
		chapterTitles: INTERIM_CHAPTER_TITLES,
		findingHighlights: {},
	})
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

	// Keep speech available even when the fallback also fails.
	expect(recordingResult).toEqual({ podcastEpisodeId: "episode-1", isTopicVideoStarted: false })
	expect(steps.filter((step) => step === "chapter")).toHaveLength(CHAPTER_TITLES.length * 2)
	expect(inspectionMixes).toEqual([{ chapterTitles: INTERIM_CHAPTER_TITLES }])
	expect(failureReasons).toEqual([])
	expect(steps).toContain(`publish@${PODCAST_EPISODE_TASK_QUEUE}`)
}, 60_000)

test("bound both script routes before publishing an interim during a read outage", async () => {
	// Observe the actual activity limits and refuse each attempt.
	const { activities, publishInputs, inspectionMixes } = toRecordingStubs("standard")
	const attempts: [boolean, number, number][] = []
	activities.outlineInspectionPodcastEpisode = async (input) => {
		// Collect the timeouts without relying on a wall clock.
		const { startToCloseTimeoutMs, scheduleToCloseTimeoutMs } = Context.current().info
		attempts.push([!!input.useFallback, startToCloseTimeoutMs, scheduleToCloseTimeoutMs])
		throw Error("Script temporarily unavailable")
	}
	// Verify the template is published only after the limited retries.
	activities.narrateStoredInspection = async () => ({
		pendingScript: true,
		chapterTitles: INTERIM_CHAPTER_TITLES,
		findingHighlights: {},
	})
	const result = await runRecording(activities, { interim: true, fromStoredReport: true })
	expect(result).toEqual({ podcastEpisodeId: "episode-1", isTopicVideoStarted: false })
	expect(attempts).toEqual([false, false, true, true].map((fallback) => [fallback, 45_000, 120_000]))
	expect(inspectionMixes).toEqual([{ chapterTitles: INTERIM_CHAPTER_TITLES }])
	expect(publishInputs).toHaveLength(1)
}, 60_000)

test("back off before sending the failed outline to the fallback", async () => {
	// Record each route and attempt time before the successful fallback.
	const { activities, inspectionMixes, publishInputs } = toRecordingStubs("standard")
	const fallbackByAttempt: boolean[] = []
	const attemptTimesMs: number[] = []
	activities.outlineInspectionPodcastEpisode = async (options) => {
		// Fail each primary attempt and record its route.
		fallbackByAttempt.push(!!options.useFallback)
		attemptTimesMs.push(await testEnvironment.currentTimeMs())
		if (!options.useFallback) {
			throw Error("temporary failure")
		}
		return { title: "A slow checkout", description: "", chapterTitles: CHAPTER_TITLES }
	}
	// Check real Temporal activity retries with the test clock.
	const result = await runRecording(activities)
	expect(result).toEqual({ podcastEpisodeId: "episode-1", isTopicVideoStarted: false })
	expect(publishInputs).toHaveLength(1)
	// Check the primary intervals independently of the fallback result.
	expect(fallbackByAttempt).toEqual([false, false, false, true])
	const [first = 0, second = 0, third = 0] = attemptTimesMs
	expect(second - first).toBeGreaterThanOrEqual(30_000)
	expect(third - second).toBeGreaterThanOrEqual(60_000)
	expect(inspectionMixes).toEqual([{ chapterTitles: CHAPTER_TITLES }])
}, 60_000)

test("publish one interim after script failure and replace it with the written edition on recovery", async () => {
	// Start with both routes refusing the outline.
	const { activities, publishInputs, inspectionMixes } = toRecordingStubs("standard")
	const write = activities.outlineInspectionPodcastEpisode
	const fallbackByAttempt: boolean[] = []
	activities.outlineInspectionPodcastEpisode = async (options) => {
		fallbackByAttempt.push(!!options.useFallback)
		throw ApplicationFailure.create({ message: "rejected", type: "RejectedScript", nonRetryable: true })
	}
	// Retain a playing interim across repeated outages.
	activities.narrateStoredInspection = async (options) => {
		expect(options.scriptRunId).toBeTruthy()
		return {
			pendingScript: true,
			keepInterim: options.replaceInterim,
			chapterTitles: INTERIM_CHAPTER_TITLES,
			findingHighlights: {},
		}
	}
	await runRecording(activities)
	await runRecording(activities, REPLACEMENT)
	expect(publishInputs).toHaveLength(1)
	expect(fallbackByAttempt).toEqual([false, true, false, true])
	// Recover through the stored report without narrating it again.
	activities.outlineInspectionPodcastEpisode = write
	await runRecording(activities, REPLACEMENT)
	expect(inspectionMixes).toEqual([{ chapterTitles: INTERIM_CHAPTER_TITLES }, { chapterTitles: CHAPTER_TITLES }])
	expect(publishInputs.map((input) => input.podcastEpisodeId)).toEqual(["episode-1", "episode-1"])
}, 60_000)

test("write the final edition after a provider outage with or without an earlier interim", async () => {
	for (const options of [{ fromStoredReport: true }, { replaceInterim: true }]) {
		// Observe the written revision and publication on each path.
		const { activities, inspectionMixes, steps, publishInputs } = toRecordingStubs("standard")
		const outline = activities.outlineInspectionPodcastEpisode
		const save = activities.saveInspectionPodcastEpisodeScript
		if (!outline || !save) {
			throw Error("Missing recording stubs")
		}
		// Bypass any public script and save the new edition privately until publication.
		activities.outlineInspectionPodcastEpisode = async (input) => {
			expect(input).toMatchObject({ scriptRunId: "final", recordingRunId: expect.any(String), replaceInterim: true })
			return outline(input)
		}
		activities.saveInspectionPodcastEpisodeScript = async (input) => {
			expect(input.revision?.outline.title).toBe("Orders")
			return save(input)
		}
		// Verify both paths reach the final mix.
		const result = await runRecording(activities, options)
		expect(result).toEqual({ podcastEpisodeId: "episode-1", isTopicVideoStarted: false })
		expect(publishInputs).toHaveLength(1)
		expect(steps).toContain(`outline@${PODCAST_EPISODE_TASK_QUEUE}`)
		expect(inspectionMixes).toEqual([{ chapterTitles: CHAPTER_TITLES }])
	}
}, 60_000)
