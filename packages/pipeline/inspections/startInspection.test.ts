// Inspection start tests: each refusal writes no row and reserves nothing.
// an unchanged commit is refused only for a manual start. one Inspection is under way at a time
import { expect, spyOn, test } from "bun:test"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import * as estimates from "@carlnotes/db/inspectionEstimates"
import { startInspection } from "./startInspection"
import {
	cutoffSpy,
	expectNothingWritten,
	FULL_READ_QUOTE,
	INCREMENTAL_READ_QUOTE,
	OWNER_ID,
	planSpy,
	reserveSpy,
	sentQueries,
	spendControlSpy,
	startManual,
	stubbedTables,
	stubInspectionStartForEachTest,
	TOPIC_ID,
	toSucceededRow,
	unreservedSpy,
	workflowSpy,
} from "./startInspectionTestFixtures"

// the stubbed connection pool and spies before each test, put back after it
stubInspectionStartForEachTest()

test("a start writes the running row, reserves the runaway guard and finishing hold, and starts the workflow", async () => {
	// Hold $48 for the $24 quote and $30 for finishing.
	const startResult = await startManual()
	expect(startResult.status).toBe("started")
	const startedRow = stubbedTables.inspectionRows.find((inspectionRow) => inspectionRow.status === "running")
	expect(reserveSpy).toHaveBeenCalledWith({
		userId: OWNER_ID,
		kind: "inspection",
		reservationId: `inspection-${startedRow?.id}`,
		maxDollars: 78,
	})
	expect(workflowSpy).toHaveBeenCalledWith(
		expect.objectContaining({
			workflowId: `inspection-${startedRow?.id}`,
			args: [{ inspectionId: startedRow?.id, reservedCents: 7800, scopedReads: true }],
		}),
	)
})

test("a funded $515 estimate reserves $1,030 for finding issues and $30 for finishing", async () => {
	// Reserve the complete quote even when the estimate alone exceeds the historical guard.
	spyOn(estimates, "loadInspectionEstimateCents").mockResolvedValue(51_500)
	unreservedSpy.mockResolvedValue(106_000)
	expect((await startManual()).status).toBe("started")
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ maxDollars: 1060 }))
	expect(workflowSpy).toHaveBeenCalledWith(
		expect.objectContaining({
			args: [expect.objectContaining({ reservedCents: 106_000 })],
		}),
	)
})

test("a smaller funded hold protects finishing work", async () => {
	// Keep the remainder of the reservation for the finding pass.
	unreservedSpy.mockResolvedValue(4000)
	expect((await startManual()).status).toBe("started")
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ maxDollars: 40 }))
})

test("a short Budget refuses a manual start before any write or model spend", async () => {
	unreservedSpy.mockResolvedValue(0)
	expect(await startManual()).toEqual({ status: "refused", refusal: "short" })
	expectNothingWritten()
})

test("each refusal writes no row and reserves nothing", async () => {
	// a plan without inspections, and a paused Inspection Repository
	planSpy.mockResolvedValue(false)
	expect(await startManual()).toEqual({ status: "refused", refusal: "planWithoutInspections" })
	planSpy.mockResolvedValue(true)
	stubbedTables.pausedAt = "2026-11-20 00:00:00+00"
	expect(await startManual()).toEqual({ status: "refused", refusal: "repositoryPaused" })
	stubbedTables.pausedAt = null

	expectNothingWritten()
})

test.each(["paused", "budget"] as const)(
	"a %s reminder with funds available keeps the full read and recording hold",
	async (status) => {
		cutoffSpy.mockResolvedValue(status)
		unreservedSpy.mockResolvedValue(7800)
		expect((await startManual()).status).toBe("started")
		expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ maxDollars: 78 }))
	},
)

test("a manual start with a baseline cannot bypass confirmation by omitting the quote", async () => {
	// The owner must see the current price before a full or incremental read.
	stubbedTables.hasReadBaseline = true
	expect(await startManual()).toEqual({ status: "previewRequired" })
	expectNothingWritten()
})

test("a changed model or policy invalidates the quote before any spend", async () => {
	// refuse a quote with the policy key of older source reader rules
	expect((await startManual(OWNER_ID, { ...FULL_READ_QUOTE, policyKey: "1.6" })).status).toBe("refused")
	expectNothingWritten()

	// Reject the earlier Fable quote even if its policy and commit still match.
	const fableQuote = { ...FULL_READ_QUOTE, inspectionModel: "anthropicPremium" as const }
	expect(await startManual(OWNER_ID, fableQuote)).toEqual({ status: "previewRequired" })
	expectNothingWritten()

	// Admit the new Opus quote for this commit.
	expect((await startManual(OWNER_ID, FULL_READ_QUOTE)).status).toBe("started")
})

test.each(["recording", "film", "speech"])("a %s pause leaves report admission open", async (pause) => {
	// isolate media-only switches
	const settings = dailySpendCutoffs.defaultSpendControlSettings()
	spendControlSpy.mockResolvedValue({
		...settings,
		isPodcastEpisodeRecordingPaused: pause === "recording",
		isTopicVideoRenderingPaused: pause === "film",
	})
	if (pause === "speech") {
		Bun.env.PODCAST_SPEECH_MODEL = ""
	}
	expect((await startManual()).status).toBe("started")
})

test("a scheduled start asks no cutoff and still meets the start gate", async () => {
	// past the cutoff, a scheduled start goes ahead
	cutoffSpy.mockResolvedValue("paused")
	const scheduledStart = await startInspection({ topicId: TOPIC_ID, trigger: "scheduled", startedByUserId: null })
	expect(scheduledStart.status).toBe("started")
	expect(cutoffSpy).not.toHaveBeenCalled()

	// A scheduled start still needs enough available funds.
	stubbedTables.inspectionRows = []
	unreservedSpy.mockResolvedValue(1000)
	expect(await startInspection({ topicId: TOPIC_ID, trigger: "scheduled", startedByUserId: null })).toEqual({
		status: "refused",
		refusal: "short",
	})
	expect(workflowSpy).toHaveBeenCalledTimes(1)
})

test("a manual start at the last succeeded Inspection's commit and module paths is refused as unchanged", async () => {
	// the same commit and module paths
	stubbedTables.inspectionRows = [toSucceededRow()]
	expect(await startManual()).toEqual({ status: "refused", refusal: "unchanged" })
	expectNothingWritten()

	// other module paths read something new
	stubbedTables.topicModulePaths = ["packages/api"]
	expect((await startManual()).status).toBe("started")
})

test("on an unchanged commit, a switched model starts only the full read that the owner asks for", async () => {
	// store a last Inspection of this commit on Fable, while the saved model is Opus
	stubbedTables.inspectionRows = [toSucceededRow({ pinnedInspectionModel: "anthropicPremium" })]
	expect(await startManual(OWNER_ID, INCREMENTAL_READ_QUOTE)).toEqual({ status: "refused", refusal: "unchanged" })
	expectNothingWritten()

	// expect the owner's full read to start
	expect((await startManual(OWNER_ID, FULL_READ_QUOTE)).status).toBe("started")
})

test("a start with a switched model keeps the incremental read of the confirmed quote", async () => {
	// store a last Inspection of an earlier commit on Fable and a read baseline, while the saved model is Opus
	stubbedTables.hasReadBaseline = true
	stubbedTables.inspectionRows = [toSucceededRow({ pinnedInspectionModel: "anthropicPremium", commitSha: "0ld0000" })]
	expect((await startManual(OWNER_ID, INCREMENTAL_READ_QUOTE)).status).toBe("started")

	// expect the running row to pin the saved model and the quoted mode
	const inspectionInsertQuery = sentQueries.find(({ text }) => text.startsWith('insert into "inspections"'))
	expect(inspectionInsertQuery?.values).toEqual(expect.arrayContaining(["incremental", "anthropicStandard"]))
	expect(inspectionInsertQuery?.values).not.toContain("anthropicPremium")
})

test("a pass that stopped at its limit, a newer commit, and a failed Inspection are not unchanged", async () => {
	// the last succeeded pass stopped at its Budget
	stubbedTables.inspectionRows = [toSucceededRow({ isPassStoppedAtBudget: true })]
	expect((await startManual()).status).toBe("started")

	// an incomplete judgment still needs verification on the same commit
	stubbedTables.inspectionRows = [toSucceededRow({ readReasons: ["first", "incomplete"] })]
	expect((await startManual()).status).toBe("started")

	// the last succeeded Inspection read an older commit
	stubbedTables.inspectionRows = [toSucceededRow({ commitSha: "0ld0000" })]
	expect((await startManual()).status).toBe("started")

	// the only Inspection at the head commit failed
	stubbedTables.inspectionRows = [toSucceededRow({ status: "failed" })]
	expect((await startManual()).status).toBe("started")
})

test("a start during an Inspection returns it, and two starts a moment apart leave one row and one reservation", async () => {
	// the Inspection under way is returned, with nothing asked or reserved
	stubbedTables.inspectionRows = [toSucceededRow({ id: "running-1", status: "running" })]
	expect(await startManual()).toEqual({ status: "underWay", inspectionId: "running-1" })
	expect(planSpy).not.toHaveBeenCalled()
	expect(stubbedTables.inspectionRows).toHaveLength(1)
	expect(reserveSpy).not.toHaveBeenCalled()

	// two editors at once: the second insert meets the first row
	stubbedTables.inspectionRows = []
	const [firstStart, secondStart] = await Promise.all([startManual("editor-1"), startManual("editor-2")])
	const runningRows = stubbedTables.inspectionRows.filter((inspectionRow) => inspectionRow.status === "running")
	expect(runningRows).toHaveLength(1)
	expect([firstStart, secondStart]).toContainEqual({ status: "underWay", inspectionId: String(runningRows[0]?.id) })
	expect(reserveSpy).toHaveBeenCalledTimes(1)
	expect(workflowSpy).toHaveBeenCalledTimes(1)
})

test("a start while the earlier Inspection's topic video renders writes a new row", async () => {
	// the earlier Inspection succeeded at an older commit and is at its rendering stage
	stubbedTables.inspectionRows = [toSucceededRow({ id: "rendering-1", commitSha: "0ld0000" })]
	const startResult = await startManual()
	expect(startResult.status).toBe("started")
	expect(stubbedTables.inspectionRows).toHaveLength(2)
})

test("a pause during admission prevents a reservation and workflow", async () => {
	// pause during the plan check
	planSpy.mockImplementationOnce(async () => {
		stubbedTables.pausedAt = "2026-11-20 00:00:00+00"
		return true
	})
	// verify that no spend was reserved
	expect(await startManual()).toEqual({ status: "refused", refusal: "repositoryPaused" })
	expect(stubbedTables.inspectionRows).toHaveLength(0)
	expect(reserveSpy).not.toHaveBeenCalled()
})

test("a member's manual start bills the owner", async () => {
	// the row and the reservation are the owner's, and the member is who started it
	await startManual("member-1")
	expect(stubbedTables.inspectionRows).toMatchObject([
		{ ownerId: OWNER_ID, startedByUserId: "member-1", status: "running" },
	])
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER_ID }))
	expect(planSpy).toHaveBeenCalledWith(OWNER_ID, "execution", 42, { inspectionKind: "performance" })
	expect(cutoffSpy).not.toHaveBeenCalled()
})
