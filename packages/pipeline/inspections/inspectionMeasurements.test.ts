import { expect, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as caches from "@carlnotes/db/statusReadCaches"
import * as reservations from "@carlnotes/models/spendReservations"
import * as analytics from "@carlnotes/server/analytics"
import * as tracing from "@carlnotes/server/monitoringTracing"
import { failInspection } from "./dispatchInspection"
import { mergeInspectionReadMetrics, saveInspectionSteps } from "./inspectionMeasurements"
import { writeInspectionStage } from "./inspectionStages"
import { countCandidates, staticCheckCounts } from "./staticCheckCounts"

test("a retry after reservation failure reports the Inspection start with a stable event ID", async () => {
	// let the reservation succeed after one failed stage write
	const inspectionId = "fef3ffa2-ef11-40d4-81aa-0e59b8ecb104"
	const pinningStageInput = { inspectionId, stage: "pinning" as const, reservedCents: 100 }
	const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
	const replaceReservationSpy = spyOn(reservations, "replaceUserSpendReservation")
		.mockResolvedValue(undefined)
		.mockRejectedValueOnce(Error("offline"))
	stubConnectionPool(() => [[{}, null, "owner", "0", "platform", false]])
	try {
		// exclude the failed attempt and repeat the acknowledged write
		await expect(writeInspectionStage(pinningStageInput)).rejects.toThrow("offline")
		expect(trackBotEventSpy).not.toHaveBeenCalled()
		await writeInspectionStage(pinningStageInput)
		await writeInspectionStage(pinningStageInput)

		// deduplicate both attempts at the transport without conflating other outcomes
		expect(
			trackBotEventSpy.mock.calls.map((captureArguments) => analytics.toBotCapture(...captureArguments).uuid),
		).toEqual([inspectionId, inspectionId])
		expect(analytics.toBotCapture("inspection_succeeded", "worker", { inspectionId }).uuid).toBeUndefined()
	} finally {
		restoreConnectionPool()
		replaceReservationSpy.mockRestore()
		trackBotEventSpy.mockRestore()
	}
})

test("an interrupted retry cannot overwrite a complete map or double count", () => {
	// keep elapsed time without carrying file counts into a later attempt
	const completedReadMetrics = mergeInspectionReadMetrics({ readAttemptCount: 1 }, 1, {
		parseWallMs: 50,
		filesParsed: 0,
		peakResidentBytes: 64000,
	})
	const interruptedRetryMetrics = mergeInspectionReadMetrics({ ...completedReadMetrics, readAttemptCount: 2 }, 2, {
		parseWallMs: 20,
		peakResidentBytes: 74000,
	})
	expect(interruptedRetryMetrics).toMatchObject({
		parseWallMs: 50,
		filesParsed: 0,
		partial_parseWallMs: 20,
		totalParseWallMs: 70,
		maxPeakResidentBytes: 74000,
		failedReadCount: 1,
	})
	expect(mergeInspectionReadMetrics(interruptedRetryMetrics, 2, {})).toEqual(interruptedRetryMetrics)
	expect(mergeInspectionReadMetrics(interruptedRetryMetrics, 1, {})).toEqual(interruptedRetryMetrics)
})

test("repeated observations skip database writes until a static measurement changes", () => {
	// retain the saved object when no new counts arrive
	const storedReadMetrics = { readAttemptCount: 2, lastMerged: 2, staticCheckMs: 4 }
	expect(mergeInspectionReadMetrics(storedReadMetrics, 2, {})).toBe(storedReadMetrics)
	expect(mergeInspectionReadMetrics(storedReadMetrics, 2, { staticCheckMs: 4, staticCheckCandidates: -1 })).toBe(
		storedReadMetrics,
	)
	expect(mergeInspectionReadMetrics(storedReadMetrics, 1, { staticCheckCandidates: 3 })).toBe(storedReadMetrics)

	// persist a measured zero once and preserve the previous read
	const zeroCandidateMetrics = mergeInspectionReadMetrics(storedReadMetrics, 2, { staticCheckCandidates: 0 })
	expect(zeroCandidateMetrics).toEqual({ ...storedReadMetrics, staticCheckCandidates: 0 })
	expect(mergeInspectionReadMetrics(zeroCandidateMetrics, 2, { staticCheckCandidates: 0 })).toBe(zeroCandidateMetrics)
	expect(storedReadMetrics).not.toHaveProperty("staticCheckCandidates")
})

test("a killed read preserves only measured numbers", () => {
	const killedReadMetrics = mergeInspectionReadMetrics({ readAttemptCount: 1 }, 1, {
		parseWallMs: 17,
		unknown: 3,
		filesParsed: NaN,
	})
	expect(killedReadMetrics.filesParsed).toBeUndefined()
	expect(killedReadMetrics.unknown).toBeUndefined()
	expect(killedReadMetrics.parseWallMs).toBe(17)
})

test("terminal writes attach the measured interval once and guard against a late stage", async () => {
	// update only a running Inspection so a second completion has no effect
	const recordInspectionMeasurementsSpy = spyOn(tracing, "recordInspectionMeasurements").mockImplementation(() => {})
	const trackBotEventSpy = spyOn(analytics, "trackBotEvent").mockImplementation(() => {})
	const clearStatusReadsSpy = spyOn(caches, "clearStatusReads").mockResolvedValue(undefined)

	// simulate one successful transition followed by stale writes
	let canUpdateInspection = true
	const stageQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith("select")) {
			return [[null, null]]
		}
		if (!canUpdateInspection) {
			return []
		}

		// return the saved timing only on the first update
		canUpdateInspection = false
		return [[{ finding: 210 }]]
	})
	try {
		// repeat the stop request to test idempotency
		for (let stopAttempt = 0; stopAttempt < 2; stopAttempt++) {
			await failInspection({ inspectionId: "test", topicId: "topic", failureReason: "stopped" })
		}

		// require every stop to test eligibility and keep the offset monotonic
		const writes = stageQueries.filter((query) => query.text.startsWith("update"))
		expect(writes).toHaveLength(2)
		expect(
			stageQueries.filter((query) => query.text.startsWith("select") && query.text.includes("for update")),
		).toHaveLength(2)
		for (const { text: queryText, values: queryParameters } of writes) {
			expect(queryText).toMatch(/where .*"status" = \$\d+/i)
			expect(queryParameters).toContain("running")
			expect(queryText).toContain("greatest(coalesce(")
			expect(queryText).toContain("for update")
			expect(queryText.match(/clock_timestamp\(\)/g)).toHaveLength(1)
		}

		// check that only the first stop reported its duration
		expect(trackBotEventSpy).toHaveBeenCalledTimes(1)
		expect(trackBotEventSpy.mock.calls[0]?.[0]).toBe("inspection_stopped")
		expect(recordInspectionMeasurementsSpy.mock.calls).toEqual([[{ finding: 210 }]])

		// require a running inspection for ordinary stages
		await writeInspectionStage({ inspectionId: "test", stage: "finding", reservedCents: 100 })
		expect(stageQueries.at(-1)?.values).toContain("running")

		// allow post-publication rendering without reopening earlier stages
		await writeInspectionStage({ inspectionId: "test", stage: "rendering", reservedCents: 100 })
		expect(stageQueries.at(-1)?.values).toContain("succeeded")
		expect(stageQueries.at(-1)?.text).toContain("in ('recording','rendering')")
		expect(recordInspectionMeasurementsSpy).toHaveBeenCalledTimes(1)
	} finally {
		// restore the database, monitoring and cache hooks
		restoreConnectionPool()
		recordInspectionMeasurementsSpy.mockRestore()
		trackBotEventSpy.mockRestore()
		clearStatusReadsSpy.mockRestore()
	}
})
test("the first completed candidate batch wins, including zero, in each activity", async () => {
	// check that concurrent expansion cannot multiply the candidate count
	const metricsByActivity: Record<string, number>[] = [{}, {}, {}]
	await Promise.all(
		metricsByActivity.map((activityMetrics, activityIndex) =>
			staticCheckCounts.run(activityMetrics, async () => {
				// repeat the first two counts and leave the third unmeasured
				if (activityIndex < 2) {
					countCandidates(activityIndex, performance.now())
					await Promise.resolve()
					countCandidates(50, performance.now())
				}
			}),
		),
	)
	expect(metricsByActivity.map((activityMetrics) => activityMetrics.staticCheckCandidates)).toEqual([0, 1, undefined])
	expect(metricsByActivity[2]?.staticCheckMs).toBeUndefined()
})

test("save only reached inspection steps and preserve earlier totals on redelivery", async () => {
	// exercise the real storage query with a local connection stub
	const stepDurationQueries = stubConnectionPool(() => [])
	const inspectionWorkflowId = `inspection-${crypto.randomUUID()}`
	const workflowStages = [
		{ name: "compareInspectionFindingsActivity", start: 15, end: 19 },
		{ name: "rankInspectionFindingsActivity", start: 22, end: 22 },
		{ name: "recordInspectionPodcastEpisodeWorkflow", start: 22, end: 50 },
		{ name: "readInspectionContextActivity", start: 5, end: 4 },
		{ name: "unknown", start: 1, end: 2 },
	]
	try {
		// ignore unrelated workflows and retain a measured zero
		expect(await saveInspectionSteps("other", workflowStages)).toEqual({})
		expect(stepDurationQueries).toHaveLength(0)
		for (let deliveryIndex = 0; deliveryIndex < 2; deliveryIndex++) {
			const stepDurationsMs = await saveInspectionSteps(inspectionWorkflowId, workflowStages)
			expect(stepDurationsMs).toEqual({ comparisonMs: 4, ranksMs: 0, recordingChildMs: 28 })
		}

		// let the stored timings win the JSON merge on either delivery
		expect(stepDurationQueries).toHaveLength(2)
		expect(stepDurationQueries[0]?.text).toContain("::jsonb || coalesce")
		expect(stepDurationQueries[0]?.values).toEqual(stepDurationQueries[1]?.values)
	} finally {
		restoreConnectionPool()
	}
})
