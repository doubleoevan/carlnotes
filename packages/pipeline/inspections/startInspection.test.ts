// the Inspection start's tests: each refusal writes no row and reserves nothing, an unchanged commit is refused only
// for a manual start, one Inspection is under way at a time, and a rejected reservation or a workflow that does not
// start fails the row. the database is a stubbed pool over a few rows, and the budget reads and Temporal are spies
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import * as inspectionEstimates from "@carlnotes/db/inspectionEstimates"
import { inspectionRepositories } from "@carlnotes/db/schema/inspections"
import * as statusReadCaches from "@carlnotes/db/statusReadCaches"
import * as spendReservations from "@carlnotes/models/spendReservations"
import { quietErrorReports } from "@carlnotes/server/monitoringTestFixtures"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import * as temporalClient from "../temporalClient"
import type { RepositoryReader } from "./repositoryReader"
import { startInspection } from "./startInspection"

// one inspection Topic of the owner, its estimate, and the commit its default branch is at
const TOPIC_ID = "topic-1"
const OWNER_ID = "owner"
const ESTIMATE_CENTS = 2400
const HEAD_COMMIT_SHA = "abc1234"

// an Inspection row as the stub keeps it
type StubInspectionRow = {
	id: string
	ownerId: string
	startedByUserId: string | null
	status: string
	failureReason: string | null
	// what the unchanged check reads of it
	commitSha: string | null
	modulePaths: string[] | null
	isPassStoppedAtBudget: boolean
	readReasons?: string[]
}

// the Inspection Repository's pause and module paths, and the Inspection rows, which each test sets
let readBaseline: { commitSha: string } | null
let pausedAt: string | null
let topicModulePaths: string[] | null
let inspectionRows: StubInspectionRow[]

// the spies each test reads
let reserveSpy: ReturnType<typeof spyOn<typeof spendReservations, "reserveWholeUserSpend">>
let releaseSpy: ReturnType<typeof spyOn<typeof spendReservations, "releaseUserSpendReservation">>
let workflowSpy: ReturnType<typeof spyOn<typeof temporalClient, "startWorkflowOnce">>
let unreservedSpy: ReturnType<typeof spyOn<typeof spendReservations, "loadUnreservedBudgetCents">>
let cutoffSpy: ReturnType<typeof spyOn<typeof authorization, "loadMonthlyBudgetCutoffStatus">>
let planSpy: ReturnType<typeof spyOn<typeof authorization, "hasInspectionPlan">>
let spendControlSpy: ReturnType<typeof spyOn<typeof dailySpendCutoffs, "loadSpendControlSettings">>

// the speech model setting, which one test empties
const restoreEnvSettings = saveEnvSettings(["PODCAST_SPEECH_MODEL"])

// a reader whose default branch is at the head commit, and which reads nothing else
const headReader = { readDefaultBranchCommit: async () => HEAD_COMMIT_SHA } as unknown as RepositoryReader

// a succeeded Inspection at a commit with the module paths it read
function toSucceededRow(overrides: Partial<StubInspectionRow> = {}): StubInspectionRow {
	return {
		id: "succeeded-1",
		ownerId: OWNER_ID,
		startedByUserId: null,
		status: "succeeded",
		failureReason: null,
		commitSha: HEAD_COMMIT_SHA,
		modulePaths: null,
		isPassStoppedAtBudget: false,
		...overrides,
	}
}

// the rows the stubbed pool returns for each query the start sends, and the inserts and updates it applies
function toQueryRows({ text, values }: { text: string; values: unknown[] }): unknown[] {
	// the Inspection Repository
	if (text.startsWith("select") && text.includes('from "topic_repositories"')) {
		return [
			toTableRow(inspectionRepositories, {
				topicId: TOPIC_ID,
				ownerId: OWNER_ID,
				inspectionKind: "performance",
				githubRepositoryId: 42,
				githubOwner: "acme",
				githubName: "shop",
				defaultBranch: "main",
				repositoryVisibility: "public",
				modulePaths: topicModulePaths,
				readBaseline,
				inspectableBytes: 2_900_000,
				pausedAt,
				pauseReason: pausedAt ? "archived" : null,
			}),
		]
	}

	// The reservation rechecks the running row's pinned payer after insertion.
	if (text.includes('from "inspections" left join "topic_repositories"') && text.includes('"inspection_payer"')) {
		return inspectionRows
			.filter((row) => row.id === values[0])
			.map((row) => [row.ownerId, "platform", "performance", null, null, null, row.status, null, "anthropicPremium"])
	}
	// the Inspection under way, and the last succeeded Inspection
	if (text.startsWith("select") && text.includes('from "inspections"')) {
		const status = values.includes("succeeded") ? "succeeded" : "running"
		const matchingRows = inspectionRows.filter((inspectionRow) => inspectionRow.status === status)
		return status === "running"
			? matchingRows.map((inspectionRow) => [inspectionRow.id])
			: matchingRows.map((inspectionRow) => [
					inspectionRow.commitSha,
					inspectionRow.modulePaths,
					inspectionRow.isPassStoppedAtBudget,
					inspectionRow.readReasons ?? null,
				])
	}

	// the insert
	if (text.startsWith('insert into "inspections"')) {
		return insertStubRow(values)
	}

	return updateStubRow(text, values)
}
function updateStubRow(statementText: string, statementValues: unknown[]): unknown[] {
	// Return the row fenced by the pinned Budget before starting the workflow.
	if (
		statementText.startsWith('update "inspections" set "finding_budget_cents"') ||
		(statementText.includes('"finding_budget_cents" =') && statementText.includes('returning "id"'))
	) {
		const runningInspection = inspectionRows.find(
			(inspectionRow) => inspectionRow.status === "running" && statementValues.includes(inspectionRow.id),
		)
		return runningInspection ? [[runningInspection.id]] : []
	}

	// a failed row
	if (statementText.startsWith('update "inspections"')) {
		const [status, failureReason] = statementValues as string[]
		const failedRow = inspectionRows.find((inspectionRow) => inspectionRow.id === statementValues.at(-1))
		Object.assign(failedRow ?? {}, { status, failureReason })
		return []
	}
	return []
}

// the insert's row, which the one-running index turns into nothing while an Inspection is under way. its values are
// Read the test row in the same order as the insert fields.
// and who started it
function insertStubRow(values: unknown[]): unknown[] {
	// an Inspection under way
	if (inspectionRows.some((inspectionRow) => inspectionRow.status === "running")) {
		return []
	}

	// the new running row
	const [inspectionId, , , , , , , , , , , , ownerId, startedByUserId] = values.map((columnValue) =>
		columnValue === null ? null : String(columnValue),
	)
	inspectionRows.push({
		...toSucceededRow(),
		id: String(inspectionId),
		ownerId: String(ownerId),
		startedByUserId: startedByUserId ?? null,
		status: "running",
	})
	return [[inspectionId]]
}

// the stubbed pool, and spies that let every start through
beforeEach(() => {
	readBaseline = null
	pausedAt = null
	topicModulePaths = null
	inspectionRows = []
	stubConnectionPool((query) => {
		// return the locked row before applying any failure update.
		if (
			query.text.startsWith('select "progress_revision", "upgrade_rows" from "inspections"') &&
			query.text.includes("for update")
		) {
			return [[null, null]]
		}
		return toQueryRows(query)
	})
	// use the configured speech model when estimating a recording.
	Bun.env.PODCAST_SPEECH_MODEL = "gemini-speech"

	// the owner's plan, budget, and estimate
	planSpy = spyOn(authorization, "hasInspectionPlan").mockResolvedValue(true)
	cutoffSpy = spyOn(authorization, "loadMonthlyBudgetCutoffStatus").mockResolvedValue("allowed")
	unreservedSpy = spyOn(spendReservations, "loadUnreservedBudgetCents").mockResolvedValue(11_500)
	spyOn(inspectionEstimates, "loadInspectionEstimateCents").mockResolvedValue(ESTIMATE_CENTS)
	spendControlSpy = spyOn(dailySpendCutoffs, "loadSpendControlSettings").mockResolvedValue(
		dailySpendCutoffs.defaultSpendControlSettings(),
	)

	// the reservation, the workflow, and the status read
	reserveSpy = spyOn(spendReservations, "reserveWholeUserSpend").mockResolvedValue("reserved")
	releaseSpy = spyOn(spendReservations, "releaseUserSpendReservation").mockResolvedValue()
	workflowSpy = spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue()
	spyOn(temporalClient, "readWorkflowStatus").mockResolvedValue(null)
	spyOn(statusReadCaches, "clearStatusReads").mockResolvedValue()
})

// put the pool, the spies, and the speech model back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
	restoreEnvSettings()
})

// a manual start by the owner
function startManual(startedByUserId = OWNER_ID): ReturnType<typeof startInspection> {
	return startInspection({ topicId: TOPIC_ID, trigger: "manual", startedByUserId, reader: headReader })
}

// that a start wrote no row and reserved nothing
function expectNothingWritten(): void {
	expect(inspectionRows.filter((inspectionRow) => inspectionRow.status === "running")).toEqual([])
	expect(reserveSpy).not.toHaveBeenCalled()
	expect(workflowSpy).not.toHaveBeenCalled()
}

test("a start writes the running row, reserves the quoted ceiling and finishing hold, and starts the workflow", async () => {
	// Hold $36 for the $24 quote and $30 for finishing.
	const startResult = await startManual()
	expect(startResult.status).toBe("started")
	const startedRow = inspectionRows.find((inspectionRow) => inspectionRow.status === "running")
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
	pausedAt = "2026-11-20 00:00:00+00"
	expect(await startManual()).toEqual({ status: "refused", refusal: "repositoryPaused" })
	pausedAt = null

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
	readBaseline = { commitSha: "older" }
	expect(await startManual()).toEqual({ status: "previewRequired" })
	expectNothingWritten()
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
	inspectionRows = []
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
	inspectionRows = [toSucceededRow()]
	expect(await startManual()).toEqual({ status: "refused", refusal: "unchanged" })
	expectNothingWritten()

	// other module paths read something new
	topicModulePaths = ["packages/api"]
	expect((await startManual()).status).toBe("started")
})

test("a pass that stopped at its limit, a newer commit, and a failed Inspection are not unchanged", async () => {
	// the last succeeded pass stopped at its Budget
	inspectionRows = [toSucceededRow({ isPassStoppedAtBudget: true })]
	expect((await startManual()).status).toBe("started")

	// an incomplete judgment still needs verification on the same commit
	inspectionRows = [toSucceededRow({ readReasons: ["first", "incomplete"] })]
	expect((await startManual()).status).toBe("started")

	// the last succeeded Inspection read an older commit
	inspectionRows = [toSucceededRow({ commitSha: "0ld0000" })]
	expect((await startManual()).status).toBe("started")

	// the only Inspection at the head commit failed
	inspectionRows = [toSucceededRow({ status: "failed" })]
	expect((await startManual()).status).toBe("started")
})

test("a start during an Inspection returns it, and two starts a moment apart leave one row and one reservation", async () => {
	// the Inspection under way is returned, with nothing asked or reserved
	inspectionRows = [toSucceededRow({ id: "running-1", status: "running" })]
	expect(await startManual()).toEqual({ status: "underWay", inspectionId: "running-1" })
	expect(planSpy).not.toHaveBeenCalled()
	expect(inspectionRows).toHaveLength(1)
	expect(reserveSpy).not.toHaveBeenCalled()

	// two editors at once: the second insert meets the first row
	inspectionRows = []
	const [firstStart, secondStart] = await Promise.all([startManual("editor-1"), startManual("editor-2")])
	const runningRows = inspectionRows.filter((inspectionRow) => inspectionRow.status === "running")
	expect(runningRows).toHaveLength(1)
	expect([firstStart, secondStart]).toContainEqual({ status: "underWay", inspectionId: String(runningRows[0]?.id) })
	expect(reserveSpy).toHaveBeenCalledTimes(1)
	expect(workflowSpy).toHaveBeenCalledTimes(1)
})

test("a start while the earlier Inspection's topic video renders writes a new row", async () => {
	// the earlier Inspection succeeded at an older commit and is at its rendering stage
	inspectionRows = [toSucceededRow({ id: "rendering-1", commitSha: "0ld0000" })]
	const startResult = await startManual()
	expect(startResult.status).toBe("started")
	expect(inspectionRows).toHaveLength(2)
})

test("a rejected reservation fails the row and is refused as short", async () => {
	// another paid action reserved first, leaving 2000 cents
	reserveSpy.mockResolvedValue("rejected")
	unreservedSpy.mockResolvedValueOnce(11_500).mockResolvedValueOnce(11_500).mockResolvedValue(2000)
	expect(await startManual()).toEqual({ status: "refused", refusal: "short", shortCents: 1500 })
	expect(inspectionRows).toMatchObject([{ status: "failed", failureReason: "reservationRejected" }])
	expect(workflowSpy).not.toHaveBeenCalled()
})

test("a workflow that does not start fails the row and releases the reservation", async () => {
	// Temporal refuses the start
	quietErrorReports()
	workflowSpy.mockRejectedValue(new Error("temporal unavailable"))
	expect(await startManual()).toEqual({ status: "unavailable" })
	const [failedRow] = inspectionRows
	expect(failedRow).toMatchObject({ status: "failed", failureReason: "workflowStartFailed" })
	expect(releaseSpy).toHaveBeenCalledWith({ userId: OWNER_ID, reservationId: `inspection-${failedRow?.id}` })
})

test("a reservation error frees the Topic before any workflow starts", async () => {
	quietErrorReports()
	reserveSpy.mockRejectedValue(new Error("reservation timed out"))
	expect(await startManual()).toEqual({ status: "unavailable" })
	expect(inspectionRows).toMatchObject([{ status: "failed", failureReason: "reservationRejected" }])
	expect(releaseSpy).toHaveBeenCalledTimes(1)
	expect(workflowSpy).not.toHaveBeenCalled()
})

test("a lost start response preserves the running workflow and its reservation", async () => {
	quietErrorReports()
	workflowSpy.mockRejectedValue(new Error("deadline exceeded"))
	spyOn(temporalClient, "readWorkflowStatus").mockResolvedValue("RUNNING")
	expect(await startManual()).toMatchObject({ status: "started" })
	expect(inspectionRows).toMatchObject([{ status: "running" }])
	expect(releaseSpy).not.toHaveBeenCalled()
})

test("a pause during admission prevents a reservation and workflow", async () => {
	// pause during the plan check
	planSpy.mockImplementationOnce(async () => {
		pausedAt = "2026-11-20 00:00:00+00"
		return true
	})
	// verify that no spend was reserved
	expect(await startManual()).toEqual({ status: "refused", refusal: "repositoryPaused" })
	expect(inspectionRows).toHaveLength(0)
	expect(reserveSpy).not.toHaveBeenCalled()
})

test("a deadline before Temporal sees the start keeps the reservation for reconciliation", async () => {
	quietErrorReports()
	workflowSpy.mockRejectedValue(new Error("deadline exceeded"))
	spyOn(temporalClient, "isTemporalTransportFailure").mockReturnValue(true)
	expect(await startManual()).toEqual({ status: "unavailable" })
	expect(inspectionRows).toMatchObject([{ status: "running" }])
	expect(releaseSpy).not.toHaveBeenCalled()
})

test("a member's manual start bills the owner", async () => {
	// the row and the reservation are the owner's, and the member is who started it
	await startManual("member-1")
	expect(inspectionRows).toMatchObject([{ ownerId: OWNER_ID, startedByUserId: "member-1", status: "running" }])
	expect(reserveSpy).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER_ID }))
	expect(planSpy).toHaveBeenCalledWith(OWNER_ID, "execution", 42, "performance")
	expect(cutoffSpy).toHaveBeenCalledWith(OWNER_ID, "manualInspections")
})
