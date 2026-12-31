// Exercise the Inspection reaper against expired workflow rows.
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as spendReservations from "@carlnotes/models/spendReservations"
import * as publishPodcastEpisode from "@carlnotes/pipeline/podcast/publishPodcastEpisode"
import { MAX_INSPECTION_MS, REAPER_MARGIN_MS } from "@carlnotes/pipeline/stageTimeouts"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import { STALE_INSPECTIONS } from "./reapedKinds"
import { reapStaleRows } from "./reaper"
import { A_DAY_AGO, NOW, spyOnTemporal } from "./reaperTestFixtures"

// Match the reaper's selected Inspection columns.
function toInspectionRow(inspectionRow: {
	topicId?: string | null
	stage?: string
	restartedAt?: Date | null
}): unknown[] {
	const { topicId = "topic-1", stage = "finding", restartedAt = null } = inspectionRow
	const startedAt = new Date(NOW.getTime() - 3 * 24 * 60 * 60 * 1000)
	return ["inspection-1", topicId, "owner-1", "performance", stage, "12.500000", startedAt, restartedAt]
}

type InspectionReapSpies = {
	sentQueries: SentQuery[]
	startSpy: ReturnType<typeof spyOn>
	reserveSpy: ReturnType<typeof spyOn>
	replaceSpy: ReturnType<typeof spyOn>
	failRecordingSpy: ReturnType<typeof spyOn>
}

// Stub the workflow status and reservation for this Inspection.
function stubInspectionReap(
	inspectionRow: unknown[],
	reservation: "reserved" | "rejected" = "reserved",
): InspectionReapSpies {
	spyOnTemporal({ isRunning: false })
	const sentQueries = stubConnectionPool(({ text }) => {
		// Return a row without a saved cursor.
		if (
			text.startsWith('select "progress_revision", "upgrade_rows" from "inspections"') &&
			text.includes("for update")
		) {
			return [[null, null]]
		}
		// Capture the queries used to claim an abandoned Inspection.
		if (text.includes('"inspection_kind"')) {
			return [inspectionRow]
		}
		if (text.startsWith('select "topic_id", "owner_id", "status" from "inspections"')) {
			return [[inspectionRow[1], "owner-1", "running"]]
		}
		return text.startsWith('select "id" from "episodes"') ? [["episode-9"]] : []
	})

	spyOn(spendReservations, "loadUnreservedBudgetCents").mockResolvedValue(5000)
	spyOn(spendReservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue(undefined)
	return {
		sentQueries,
		startSpy: spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue(undefined),
		reserveSpy: spyOn(spendReservations, "reserveWholeUserSpend").mockResolvedValue(reservation),
		replaceSpy: spyOn(spendReservations, "replaceUserSpendReservation").mockResolvedValue(undefined),
		failRecordingSpy: spyOn(publishPodcastEpisode, "failPodcastEpisode").mockResolvedValue(undefined),
	}
}

test("the reaper reads only the Inspections still running past an Inspection's longest run", async () => {
	const { sentQueries } = stubInspectionReap(toInspectionRow({}))
	await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })

	// Check the literal status independently of the query parameters.
	const readQuery = sentQueries[0]
	expect(readQuery?.text).toContain(`"inspections"."status" = 'running'`)
	expect(readQuery?.text).toContain(`coalesce("inspections"."restarted_at", "inspections"."started_at") < `)
	expect(readQuery?.text).toContain(`order by "inspections"."started_at" asc limit `)

	// Check the timeout for an Inspection still preparing its read.
	expect(STALE_INSPECTIONS.limitMs).toBe(MAX_INSPECTION_MS + REAPER_MARGIN_MS)
	expect(MAX_INSPECTION_MS).toBe(233_163_000)
})

test("a quoted run with no stored pass limit restarts after $600 without resetting spend", async () => {
	// Recover the ceiling of a $515 quote from the row when no separate finding limit survived.
	const runningInspection = toInspectionRow({}).with(5, "600.000000")
	const { startSpy, reserveSpy } = stubInspectionReap([...runningInspection, null, null, null, 51_500])
	expect(await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })).toMatchObject({ restarted: 1, failed: 0 })

	// Renew only the $460 still authorized, including finishing funds.
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ maxDollars: 460 }))
	expect(startSpy.mock.calls[0]?.[0]).toMatchObject({
		args: [{ inspectionId: "inspection-1", reservedCents: 106_000 }],
	})
})

test("an Inspection whose workflow is gone starts again once under its own id, even above the remaining Budget", async () => {
	const { sentQueries, startSpy, reserveSpy, failRecordingSpy } = stubInspectionReap(toInspectionRow({}))
	expect(await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })).toMatchObject({ restarted: 1, failed: 0 })

	// Reserve the rest of the pass even when the owner has only $50 left.
	const reservedCents = toInspectionReservationCents("performance")
	expect(reserveSpy.mock.calls).toEqual([
		[
			{
				userId: "owner-1",
				kind: "inspection",
				reservationId: "inspection-inspection-1",
				isSoftBudget: true,
				maxDollars: (reservedCents - 1250) / 100,
			},
		],
	])

	// Reuse the original workflow identity.
	expect(temporalClient.isWorkflowRunning).toHaveBeenCalledWith("inspection-inspection-1")
	expect(startSpy.mock.calls[0]?.[0]).toMatchObject({
		workflowId: "inspection-inspection-1",
		args: [{ inspectionId: "inspection-1", reservedCents }],
	})
	const restartQuery = sentQueries.find(({ text }) => text.startsWith('update "inspections"'))
	expect(restartQuery?.text).toContain(`set "restarted_at" = `)
	expect(restartQuery?.values).toContain("running")
	expect(failRecordingSpy).not.toHaveBeenCalled()
})

test("an Inspection at its recording stage starts again holding the recording's reservation", async () => {
	const { startSpy, reserveSpy, replaceSpy } = stubInspectionReap(toInspectionRow({ stage: "recording" }))
	expect(await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })).toMatchObject({ restarted: 1 })

	// Keep the recording allowance through the recording stage.
	expect(reserveSpy).not.toHaveBeenCalled()
	expect(replaceSpy.mock.calls[0]?.[0]).toMatchObject({ reservationId: "inspection-inspection-1", maxDollars: 15 })
	expect(startSpy.mock.calls[0]?.[0]).toMatchObject({ args: [{ inspectionId: "inspection-1", reservedCents: 1250 }] })
})

test("an Inspection whose reservation is rejected is failed with no start", async () => {
	const { sentQueries, startSpy } = stubInspectionReap(toInspectionRow({}), "rejected")
	expect(await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })).toMatchObject({ restarted: 0, failed: 1 })
	expect(startSpy).not.toHaveBeenCalled()
	const failQuery = sentQueries.find(({ text }) => text.startsWith('update "inspections" set "status"'))
	expect(failQuery?.values).toContain("reservationRejected")
})

test("an Inspection that was already started again is failed, and its recording fails with it", async () => {
	const { sentQueries, startSpy, failRecordingSpy } = stubInspectionReap(toInspectionRow({ restartedAt: A_DAY_AGO }))
	expect(await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })).toMatchObject({ restarted: 0, failed: 1 })

	// Check the failure and release together.
	expect(startSpy).not.toHaveBeenCalled()
	const failQuery = sentQueries.find(({ text }) => text.startsWith('update "inspections" set "status"'))
	expect(failQuery?.values).toEqual(expect.arrayContaining(["failed", "reaped", "inspection-1"]))
	expect(failQuery?.text).not.toContain(', "stage" =')
	expect(failQuery?.text).toContain('"stage_durations_ms" =')
	expect(failRecordingSpy.mock.calls).toEqual([[{ podcastEpisodeId: "episode-9", reason: "reaped" }]])
	expect(spendReservations.releaseUserSpendReservation).toHaveBeenCalledWith({
		userId: "owner-1",
		reservationId: "inspection-inspection-1",
	})
})

test("an Inspection whose Topic was deleted is failed with no restart", async () => {
	const { sentQueries, startSpy } = stubInspectionReap(toInspectionRow({ topicId: null }))
	expect(await reapStaleRows({ reapedKind: STALE_INSPECTIONS, now: NOW })).toMatchObject({ restarted: 0, failed: 1 })
	expect(startSpy).not.toHaveBeenCalled()
	const failQuery = sentQueries.find(({ text }) => text.startsWith('update "inspections" set "status"'))
	expect(failQuery?.values).toContain("topicDeleted")
})

// Isolate mocked workflow and database clients.
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})
