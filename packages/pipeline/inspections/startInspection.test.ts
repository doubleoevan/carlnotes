// Inspection start tests: each refusal writes no row and reserves nothing.
// an unchanged commit is refused only for a manual start. one Inspection is under way at a time
import { expect, test } from "bun:test"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import { inspectionPolicyKey } from "./inspectionScopes"
import { toModulePathsHash } from "./inspectionSnapshot"
import { startInspection } from "./startInspection"
import {
	cutoffSpy,
	expectNothingWritten,
	HEAD_COMMIT_SHA,
	OWNER_ID,
	planSpy,
	reserveSpy,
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

test("a start writes the running row, reserves the quoted ceiling and finishing hold, and starts the workflow", async () => {
	// Hold $36 for the $24 quote and $30 for finishing.
	const startResult = await startManual()
	expect(startResult.status).toBe("started")
	const startedRow = stubbedTables.inspectionRows.find((inspectionRow) => inspectionRow.status === "running")
	expect(reserveSpy).toHaveBeenCalledWith({
		userId: OWNER_ID,
		kind: "inspection",
		reservationId: `inspection-${startedRow?.id}`,
		maxDollars: 66,
	})
	expect(workflowSpy).toHaveBeenCalledWith(
		expect.objectContaining({
			workflowId: `inspection-${startedRow?.id}`,
			args: [{ inspectionId: startedRow?.id, reservedCents: 6600, scopedReads: true }],
		}),
	)
})

test("each refusal writes no row and reserves nothing", async () => {
	// a plan without inspections, and a paused Inspection Repository
	planSpy.mockResolvedValue(false)
	expect(await startManual()).toEqual({ status: "refused", refusal: "planWithoutInspections" })
	planSpy.mockResolvedValue(true)
	stubbedTables.pausedAt = "2026-11-20 00:00:00+00"
	expect(await startManual()).toEqual({ status: "refused", refusal: "repositoryPaused" })
	stubbedTables.pausedAt = null

	// a spent budget, then the cutoff, which is refused as paused and not as short
	cutoffSpy.mockResolvedValue("budget")
	expect(await startManual()).toEqual({ status: "refused", refusal: "budgetSpent" })
	cutoffSpy.mockResolvedValue("paused")
	unreservedSpy.mockResolvedValue(100)
	expect(await startManual()).toEqual({ status: "refused", refusal: "paused" })

	// 2350 cents left is 1150 cents short of the 3,500 cents a start needs above the 2400 cent estimate: the 1,500 cent
	// architecture and recheck limit, the 1,500 cent recording, and the 500 cent minimum estimate
	cutoffSpy.mockResolvedValue("allowed")
	unreservedSpy.mockResolvedValue(2350)
	expect(await startManual()).toEqual({ status: "refused", refusal: "short", shortCents: 1150 })
	expectNothingWritten()
})

test("a manual start with a baseline cannot bypass confirmation by omitting the quote", async () => {
	// The owner must see the current price before a full or incremental read.
	stubbedTables.hasReadBaseline = true
	expect(await startManual()).toEqual({ status: "previewRequired" })
	expectNothingWritten()
})

test("a confirmation made under an earlier policy key is refused before any spend", async () => {
	// the same quote, confirmed before and after the source reader's rules changed
	const inspectionQuote = {
		topicId: TOPIC_ID,
		ownerId: OWNER_ID,
		ownerFull: true,
		mode: "full" as const,
		selection: toModulePathsHash(null, "performance"),
		commitSha: HEAD_COMMIT_SHA,
		alias: "fixture",
		estimateCents: 2400,
		payer: "platform" as const,
		platformHoldCents: 6600,
		customerHoldCents: 0,
		changedBytes: 100,
		totalBytes: 100,
		reasons: ["owner"],
		baseline: null,
	}
	const start = { topicId: TOPIC_ID, trigger: "manual" as const, startedByUserId: OWNER_ID }
	expect((await startInspection({ ...start, quote: { ...inspectionQuote, policyKey: "1.6" } })).status).toBe("refused")
	expectNothingWritten()

	// the current key starts the read
	const currentQuote = { ...inspectionQuote, policyKey: inspectionPolicyKey("performance") }
	expect((await startInspection({ ...start, quote: currentQuote })).status).toBe("started")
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

	// short of the 3,000 cents a start needs it writes no row
	stubbedTables.inspectionRows = []
	reserveSpy.mockClear()
	workflowSpy.mockClear()
	unreservedSpy.mockResolvedValue(1000)
	expect(await startInspection({ topicId: TOPIC_ID, trigger: "scheduled", startedByUserId: null })).toEqual({
		status: "refused",
		refusal: "short",
		shortCents: 2500,
	})
	expectNothingWritten()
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
	expect(planSpy).toHaveBeenCalledWith(OWNER_ID, "execution", 42, "performance")
	expect(cutoffSpy).toHaveBeenCalledWith(OWNER_ID, "manualInspections")
})
