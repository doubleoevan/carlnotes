import { expect, test } from "bun:test"
import type { InspectionGap } from "@carlnotes/contracts/inspections"
import {
	ARCHIVE_TOO_LARGE_FAILURE_TYPE,
	INSPECTION_ENRICHMENT_TASK_QUEUE,
	INSPECTION_TASK_QUEUE,
	INSPECTION_WRITE_TASK_QUEUE,
	STOP_INSPECTION_FINDING_PASS,
} from "@carlnotes/contracts/inspectionWork"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { ApplicationFailure, Context } from "@temporalio/activity"

import {
	ALL_STAGES,
	setUpInspectionWorkflowTests,
	toInspectionStubs,
	WORKFLOWS_PATH,
} from "./inspectionActivityTestFixtures"

import { runTestWorkflow } from "./workflowTestFixtures"

const { runInspection, environment } = setUpInspectionWorkflowTests()

test("an activated Inspection sends only its field notes, titles and ranks to the enrichment worker", async () => {
	// Record the queue for each model step in a complete Inspection.
	const { activities, stages } = toInspectionStubs()
	const steps: string[] = []
	const recordQueue = async (): Promise<void> => {
		// Identify the actual polling worker.
		const { activityType, taskQueue } = Context.current().info
		steps.push(`${activityType}/${taskQueue}`)
	}
	// Observe all three activity types.
	const enrichment = {
		updateInspectionFieldNotesActivity: recordQueue,
		writeInspectionFindingTitlesActivity: recordQueue,
		rankInspectionFindingsActivity: recordQueue,
	}

	// Register every step on the old queue to catch accidental fallback.
	const result = await runTestWorkflow({
		testEnvironment: environment(),
		workflowName: "runInspectionWorkflow",
		workflowArgs: [{ inspectionId: "enrichment", reservedCents: 2000, scopedReads: true, useEnrichmentQueue: true }],
		taskQueue: INSPECTION_TASK_QUEUE,
		workers: [
			{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath: WORKFLOWS_PATH, activities },
			{ taskQueue: INSPECTION_WRITE_TASK_QUEUE, activities: { ...activities, ...enrichment } },
			{ taskQueue: INSPECTION_ENRICHMENT_TASK_QUEUE, activities: enrichment },
		],
	})
	expect(result).toBeUndefined()
	expect(stages).toEqual(ALL_STAGES)
	expect(steps).toEqual(Object.keys(enrichment).map((name) => `${name}/${INSPECTION_ENRICHMENT_TASK_QUEUE}`))
}, 60_000)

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
		"succeed",
		"email",
		"fieldNotes",
		"findingTitles",
		"ask",
		"record",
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

test("an exhausted comparison publishes the available findings without a comparison", async () => {
	let compareAttemptCount = 0
	const { steps, stages, failureReasons, activities } = toInspectionStubs()
	activities.compareInspectionFindingsActivity = async () => {
		compareAttemptCount += 1
		throw new Error("the database went away")
	}
	const workflowResult = await runInspection(activities)

	// publish once through the fallback after bounded retries
	expect(workflowResult).toBeUndefined()
	expect(compareAttemptCount).toBe(3)
	expect(stages.at(-1)).toBe("done")
	expect(steps).toContain("fallback")
	// require both markers before comparing their positions
	expect(steps).toContain("succeed")
	expect(steps).toContain("record")
	expect(steps.indexOf("succeed")).toBeLessThan(steps.indexOf("record"))
	expect(failureReasons).toEqual([])
}, 60_000)

test("an Inspection without any result to publish fails once and ends its workflow", async () => {
	// neither the comparison nor the stored findings give a report
	const { stages, failureReasons, activities } = toInspectionStubs()
	activities.compareInspectionFindingsActivity = async () => {
		throw ApplicationFailure.nonRetryable("the database went away")
	}
	activities.publishInspectionFallbackActivity = async () => false
	const workflowResult = await runInspection(activities)

	// the workflow ends, because Temporal repeats its last step without an end only for a plain error
	expect(workflowResult).toBeInstanceOf(Error)
	expect(stages.at(-1)).toBe("comparing")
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

test("a recording pause still on after a day leaves a published report and one email", async () => {
	const { steps, stages, failureReasons, recordStep, activities } = toInspectionStubs()
	activities.askInspectionRecordingPauseActivity = async () => recordStep("ask", true)
	const workflowResult = await runInspection(activities)

	// an ask at the start and after each of the 96 waits of 15 minutes, no recording, and the recording stage kept
	expect(workflowResult).toBeUndefined()
	expect(steps.filter((step) => step === "ask")).toHaveLength(97)
	expect(steps).toContain("compare")
	expect(steps).not.toContain("record")
	// keep report success and release the email before the next poll.
	expect(stages.at(-1)).toBe("done")
	expect(steps.filter((step) => step === "email")).toHaveLength(1)
	expect(steps.indexOf("email")).toBeLessThan(steps.lastIndexOf("ask"))
	expect(failureReasons).toEqual([])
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

test("a podcast episode deleted while its topic video renders ends the rendering stage at the next read", async () => {
	const { steps, stages, failureReasons, recordStep, activities } = toInspectionStubs()
	activities.readInspectionTopicVideoStatusActivity = async () => recordStep("video", "podcastEpisodeDeleted")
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

test("ten minutes without a model resumes the real pending step exactly once with no probe spend", async () => {
	const { steps, activities } = toInspectionStubs()
	let inspectionFindingAttemptCount = 0
	let chargedStepCount = 0
	// Verify the first outage publishes before waiting.
	const interim: number[] = []
	const editions: string[] = []
	const record = activities.recordInspectionPodcastEpisodeTestActivity
	if (!record) {
		throw new Error("Missing test recorder")
	}
	// Retain both edition markers in their launch order.
	activities.recordInspectionPodcastEpisodeTestActivity = async (input) => {
		editions.push(input.interim ? "interim" : input.replaceInterim && input.fromStoredReport ? "replacement" : "first")
		return record(input)
	}
	// Track publication independently of recording.
	activities.publishInspectionFallbackActivity = async (input) => {
		expect(input.interim).toBeTrue()
		interim.push(inspectionFindingAttemptCount)
		return true
	}
	// Track every automatic retry without making a probe call.
	activities.findInspectionFindingsActivity = async ({ inspectionId }) => {
		// cross ten minutes on the fifth wait after four waits totaling seven and a half minutes
		if (++inspectionFindingAttemptCount <= 5) {
			expect(chargedStepCount).toBe(0)
			return {
				inspectionId,
				version: 1,
				step: 1,
				findingCount: 1,
				coveredFileCount: 1,
				remainingDollars: 1,
				revision: 1,
				ending: "outage",
			}
		}
		chargedStepCount++
		return {
			inspectionId,
			version: 1,
			step: 2,
			findingCount: 2,
			coveredFileCount: 2,
			remainingDollars: 0,
			revision: 2,
			ending: "finished",
		}
	}
	// verify that only the successful step was charged.
	await runInspection(activities)
	expect(inspectionFindingAttemptCount).toBe(6)
	expect(chargedStepCount).toBe(1)
	expect(interim).toEqual([1])
	// Verify that resuming replaces the interim edition and sends only one report.
	expect(editions).toEqual(["interim", "replacement"])
	expect(steps.indexOf("record")).toBeLessThan(steps.indexOf("compare"))
	expect(steps).toContain("succeed")
	expect(steps.filter((step) => step === "email")).toHaveLength(1)
}, 60000)

test("the one-hour outage limit retains interim publication and releases media and email", async () => {
	let inspectionFindingAttemptCount = 0
	const { activities, steps } = toInspectionStubs()
	activities.findInspectionFindingsActivity = async ({ inspectionId }) => {
		inspectionFindingAttemptCount++
		return {
			inspectionId,
			version: 1,
			step: 1,
			findingCount: 1,
			coveredFileCount: 1,
			remainingDollars: 1,
			revision: 1,
			ending: "outage",
		}
	}
	// require the entire timer budget, including the last wait with no new provider call
	let outageWaitMs: number | undefined
	activities.compareInspectionFindingsActivity = async (input) => {
		outageWaitMs = input.outageWaitMs
		expect(input.gaps).toEqual([{ reason: "outage" }])
		return { newCount: 1, stillOpenCount: 0, reopenedCount: 0, fixedCount: 0 }
	}
	// stop before another real call at the deadline.
	await runInspection(activities)
	// exclude activity runtime from the hour and require the final shortened timer
	expect(outageWaitMs).toBeGreaterThan(3_590_000)
	expect(outageWaitMs).toBeLessThanOrEqual(3_600_000)
	expect(inspectionFindingAttemptCount).toBe(15)
	expect(steps).toContain("fallback")
	expect(steps).toContain("email")
	expect(steps).toContain("record")
	expect(steps).not.toContain("recheck")
}, 60000)

test("an outage after new responses gets an hour of its own", async () => {
	let inspectionFindingAttemptCount = 0
	const { activities } = toInspectionStubs()
	activities.findInspectionFindingsActivity = async ({ inspectionId }) => {
		// lose the provider for almost an hour, answer one request, lose it again for ten minutes and finish
		inspectionFindingAttemptCount++
		const hasNewResponse = inspectionFindingAttemptCount >= 14
		return {
			inspectionId,
			version: 1,
			step: 1,
			findingCount: 1,
			coveredFileCount: 1,
			remainingDollars: hasNewResponse ? 1 : 2,
			revision: 1,
			ending: inspectionFindingAttemptCount < 19 ? "outage" : "finished",
		}
	}
	// expect a wait of more than an hour in all and no gap
	let outageWaitMs: number | undefined
	activities.compareInspectionFindingsActivity = async (input) => {
		outageWaitMs = input.outageWaitMs
		expect(input.gaps).toEqual([])
		return { newCount: 1, stillOpenCount: 0, reopenedCount: 0, fixedCount: 0 }
	}
	// run the pass to its end
	await runInspection(activities)
	expect(inspectionFindingAttemptCount).toBe(19)
	expect(outageWaitMs).toBeGreaterThan(3_600_000)
}, 60000)

test("unavailable context, an exhausted pass, ranking and failed recording still release the report email", async () => {
	const { activities, steps, failureReasons } = toInspectionStubs()
	const fail = async (): Promise<never> => {
		throw ApplicationFailure.nonRetryable("dependency unavailable")
	}
	// fail independent activities in the same run.
	activities.readInspectionContextActivity = fail
	activities.findInspectionFindingsActivity = fail
	activities.rankInspectionFindingsActivity = fail
	activities.recordInspectionPodcastEpisodeTestActivity = fail
	activities.compareInspectionFindingsActivity = async ({ gaps }) => {
		expect(gaps).toEqual([{ reason: "context" }, { reason: "error" }])
		return { newCount: 1, stillOpenCount: 0, reopenedCount: 0, fixedCount: 0 }
	}
	// A failed child cannot undo the publication or block delivery.
	await runInspection(activities)
	expect(steps).toContain("succeed")
	expect(steps.filter((step) => step === "email")).toHaveLength(1)
	expect(steps).not.toContain("video")
	expect(failureReasons).toEqual([])
}, 60000)

test("a recheck outage that lasts an hour still requests a written replacement", async () => {
	const { activities, steps, recordStep } = toInspectionStubs()
	activities.recheckInspectionFindingsActivity = async () => "outage"
	// keep the gaps of the final report
	let reportGaps: InspectionGap[] | undefined
	activities.compareInspectionFindingsActivity = async ({ gaps }) => {
		reportGaps = gaps
		return recordStep("compare", "published")
	}
	// Check the stored interim and written replacement requests.
	const record = activities.recordInspectionPodcastEpisodeTestActivity
	const editions: unknown[] = []
	activities.recordInspectionPodcastEpisodeTestActivity = async (input) => {
		editions.push(input)
		// Relay the child result to the waiting parent.
		if (!record) {
			throw Error("Missing recorder")
		}
		return record(input)
	}
	await runInspection(activities)
	expect(editions).toEqual([
		expect.objectContaining({ interim: true, fromStoredReport: true }),
		{ inspectionId: expect.any(String), replaceInterim: true, fromStoredReport: true },
	])
	expect(steps.filter((step) => step === "record")).toHaveLength(2)
	expect(steps.filter((step) => step === "email")).toHaveLength(1)
	expect(steps).toContain("compare")
	// expect the missed recheck beside the outage, which tells it from an outage that cut off the read
	expect(reportGaps).toEqual([{ reason: "outage" }, { reason: "recheck" }])
}, 60_000)

test("resume verification during a slow interim publication and publish the final report once", async () => {
	const { steps, activities } = toInspectionStubs()
	let attempts = 0
	const resumed = Promise.withResolvers<void>()
	// Block interim publication until the independent retry reaches verification.
	activities.publishInspectionFallbackActivity = async ({ interim }) => {
		expect(interim).toBeTrue()
		await resumed.promise
		return true
	}
	// Resume the pending judgment before allowing publication to return.
	activities.recheckInspectionFindingsActivity = async ({ outageWaitMs }) => {
		if (++attempts === 1) {
			return "outage"
		}
		expect(outageWaitMs).toBeGreaterThan(0)
		resumed.resolve()
		return undefined
	}
	// Run the retry with the same Inspection and send only the final notification.
	await runInspection(activities)
	expect(attempts).toBe(2)
	expect(steps.filter((step) => step === "email")).toHaveLength(1)
	expect(steps.filter((step) => step === "compare")).toHaveLength(1)
}, 60_000)

test("a failed recheck keeps the earlier issues and recording denial releases without a film", async () => {
	const { activities, steps } = toInspectionStubs()
	const reject = async (): Promise<never> => {
		throw ApplicationFailure.nonRetryable("denied")
	}
	// reject both the recheck and the call that admits recording.
	activities.recheckInspectionFindingsActivity = reject
	activities.askInspectionRecordingPauseActivity = reject
	activities.compareInspectionFindingsActivity = async ({ gaps }) => {
		expect(gaps).toEqual([{ reason: "recheck" }])
		return { newCount: 1, stillOpenCount: 0, reopenedCount: 0, fixedCount: 0 }
	}
	// keep delivery independent of the recording child.
	await runInspection(activities)
	expect(steps).toContain("succeed")
	expect(steps.filter((name) => name === "email")).toHaveLength(1)
	expect(steps).not.toContain("record")
}, 60000)

test("Stop wakes an outage and finishes comparison, publication, episode, film and mail once", async () => {
	const { activities, steps: workflowSteps, stages: inspectionStages } = toInspectionStubs()
	let attempts = 0
	activities.findInspectionFindingsActivity = async ({ inspectionId }) => {
		// Deliver two identical requests after the provider suspended the finding pass.
		if (++attempts === 1) {
			const workflowId = Context.current().info.workflowExecution?.workflowId
			if (!workflowId) {
				throw new Error("Missing test workflow ID")
			}
			// Repeat the signal while the activity still owns the attempt.
			const workflowHandle = environment().client.workflow.getHandle(workflowId)
			await workflowHandle.signal(STOP_INSPECTION_FINDING_PASS)
			await workflowHandle.signal(STOP_INSPECTION_FINDING_PASS)
			return {
				inspectionId,
				version: 1,
				step: 1,
				findingCount: 1,
				coveredFileCount: 1,
				remainingDollars: 2,
				revision: 1,
				ending: "outage",
			}
		}
		throw ApplicationFailure.nonRetryable("Stop must not dispatch another attempt")
	}
	// Drain local progress without cancelling publication or recording.
	expect(await runInspection(activities, true)).toBeUndefined()
	expect(attempts).toBe(1)
	expect(inspectionStages).toEqual(ALL_STAGES)
	expect(workflowSteps).toEqual([
		"pin",
		"snapshot",
		"context",

		"compare",
		"succeed",
		"email",
		"fieldNotes",
		"findingTitles",
		"ask",
		"record",
		"video",
	])
}, 60000)
