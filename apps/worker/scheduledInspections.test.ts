// the sweep's scheduled Inspections: an unchanged commit starts nothing and asks no gate, a moved commit or changed
// module paths start a scheduled Inspection, a rejection for budget sends one notice a UTC month, a failed scheduled
// Inspection is started again once, an admin's pause reads nothing, a Topic that throws is reported and passed over,
// and a lost lease starts nothing after it
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionRepositoryPause from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import * as startInspectionModule from "@carlnotes/pipeline/inspections/startInspection"
import * as monitoring from "@carlnotes/server/monitoring"
import { startScheduledInspections } from "./scheduledInspections"
import {
	addDueInspectionRepository,
	type FakeInspection,
	fakeInspections,
	NOW,
	noticeDeliveryIds,
	quietRepositoryIds,
	readRepositoryIds,
	runScheduledInspectionsStage,
	sentQueries,
	setInspectionStartResult,
	startedTopicIds,
	startResult,
	stubScheduledInspectionStage,
	toCommitCheckWrites,
	toFakeRepositoryReader,
	toReaderFailingFor,
} from "./scheduledInspectionsTestFixtures"

// empty fake tables, an owner on the plan unless off-plan, a start that starts, and no admin's pause
beforeEach(stubScheduledInspectionStage)

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a moved commit and changed module paths each start a scheduled Inspection", async () => {
	// topic-1's commit moved, and topic-2's commit stayed while an editor picked other module paths
	addDueInspectionRepository("topic-1")
	addDueInspectionRepository("topic-2", { modulePaths: ["apps/api"] })
	quietRepositoryIds.add(2)
	const stageSummary = await runScheduledInspectionsStage()

	// both start as scheduled Inspections that no user started
	expect(startedTopicIds).toEqual(["topic-1", "topic-2"])
	expect(stageSummary).toMatchObject({ scheduled: 2, started: 2, unchanged: 0 })
	expect(startInspectionModule.startInspection).toHaveBeenCalledWith(
		expect.objectContaining({ topicId: "topic-2", trigger: "scheduled", startedByUserId: null }),
	)
})

test("a scheduled Tech Stack inspection checks new releases on an unchanged commit", async () => {
	// A weekly package update can arrive without a local commit.
	addDueInspectionRepository("topic-1", { inspectionKind: "upgrades" })
	quietRepositoryIds.add(1)
	expect(await runScheduledInspectionsStage()).toMatchObject({ started: 1, unchanged: 0 })
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("an unchanged commit writes the check time, asks no gate, and sends no notice even on a short budget", async () => {
	// a quiet repository whose owner's budget is short
	addDueInspectionRepository("topic-1")
	quietRepositoryIds.add(1)
	setInspectionStartResult({ status: "refused", refusal: "short", shortCents: 900 })
	const stageSummary = await runScheduledInspectionsStage()

	// the check time alone, with no start and no notice
	expect(stageSummary).toMatchObject({ scheduled: 1, unchanged: 1, started: 0, skippedForBudget: 0 })
	expect(startedTopicIds).toEqual([])
	expect(noticeDeliveryIds).toEqual([])
	expect(toCommitCheckWrites()).toHaveLength(1)
	expect(sentQueries.some(({ text }) => text.includes('into "inspections"'))).toBe(false)
})

test("a Topic with no succeeded Inspection starts whatever the commit", async () => {
	// its only Inspection failed, so no commit is the inspected one
	addDueInspectionRepository("topic-1", { inspectedCommitSha: null })
	const failedInspection = fakeInspections[0] as FakeInspection
	Object.assign(failedInspection, { status: "failed", trigger: "creation" })
	quietRepositoryIds.add(1)
	await runScheduledInspectionsStage()
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a refusal for budget sends one notice in a UTC month and the next month's sends its own", async () => {
	// a moved commit and a short budget on three sweeps, each a day apart so the daily read comes again
	addDueInspectionRepository("topic-1")
	setInspectionStartResult({ status: "refused", refusal: "short", shortCents: 900 })
	for (const dayOffset of [0, 1, 2]) {
		const stageSummary = await runScheduledInspectionsStage(new Date(NOW.getTime() + dayOffset * DAY_MS))
		expect(stageSummary.skippedForBudget).toBe(1)
	}

	// one notice in April, then May's own
	expect(noticeDeliveryIds).toEqual(["topic-1/budget/2026-04"])
	await runScheduledInspectionsStage(new Date("2026-05-02T12:00:00Z"))
	expect(noticeDeliveryIds).toEqual(["topic-1/budget/2026-04", "topic-1/budget/2026-05"])

	// no Inspection row was written by the skips, and each skip wrote the check time
	expect(sentQueries.some(({ text }) => text.includes('into "inspections"'))).toBe(false)
	expect(toCommitCheckWrites()).toHaveLength(4)
})

test("a failed scheduled Inspection is started again a day later, and a failed retry waits for the next month", async () => {
	// a scheduled Inspection that failed 25 hours ago
	addDueInspectionRepository("topic-1")
	const failedScheduled = fakeInspections[0] as FakeInspection
	Object.assign(failedScheduled, { status: "failed", startedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000) })
	await runScheduledInspectionsStage()
	expect(startedTopicIds).toEqual(["topic-1"])

	// its retry failed too, so two days later nothing is due
	startedTopicIds.length = 0
	fakeInspections.push({ ...failedScheduled, startedAt: new Date(NOW.getTime() - 60 * 60 * 1000) })
	const stageSummary = await runScheduledInspectionsStage(new Date(NOW.getTime() + 2 * DAY_MS))
	expect(stageSummary.scheduled).toBe(0)
	expect(startedTopicIds).toEqual([])
})

test("an admin's pause reads and starts nothing and leaves the Topic scheduled", async () => {
	addDueInspectionRepository("topic-1")
	spyOn(startInspectionModule, "isInspectionSwitchedOff").mockResolvedValue(true)
	const stageSummary = await runScheduledInspectionsStage()
	expect(stageSummary.scheduled).toBe(0)
	expect(readRepositoryIds).toEqual([])
	expect(sentQueries).toEqual([])
})

test("a repository that turned private pauses its Inspection Repository and the next Topic goes on", async () => {
	// topic-1's repository reads as not found, which a private one does
	addDueInspectionRepository("topic-1")
	addDueInspectionRepository("topic-2")
	const repositoryReader = toReaderFailingFor(1, new RepositoryReadError("notFound", "not found"))
	const stageSummary = await startScheduledInspections({
		now: NOW,
		signal: new AbortController().signal,
		reader: repositoryReader,
	})

	// the pause for topic-1, and topic-2's start
	expect(inspectionRepositoryPause.pauseInspectionRepository).toHaveBeenCalledWith({
		topicId: "topic-1",
		pauseReason: "unavailable",
	})
	expect(stageSummary).toMatchObject({ paused: 1, started: 1 })
	expect(startedTopicIds).toEqual(["topic-2"])
})

test("a Topic whose read throws is reported and the next Topic goes on", async () => {
	addDueInspectionRepository("topic-1")
	addDueInspectionRepository("topic-2")
	const repositoryReader = toReaderFailingFor(1, new Error("GitHub is down"))
	const stageSummary = await startScheduledInspections({
		now: NOW,
		signal: new AbortController().signal,
		reader: repositoryReader,
	})

	// one failure reported under the Topic, and the next Topic's start
	expect(stageSummary).toMatchObject({ failed: 1, started: 1 })
	expect(monitoring.reportError).toHaveBeenCalledWith(expect.any(Error), "inspection", {
		step: "schedule",
		topicId: "topic-1",
	})
})

test("losing the lease during the commit read stops the last Topic before its inspection starts", async () => {
	// The read finishes after another sweep takes over.
	addDueInspectionRepository("topic-1")
	const controller = new AbortController()
	const repositoryReader = toFakeRepositoryReader()
	spyOn(repositoryReader, "readDefaultBranchCommit").mockImplementation(async () => {
		controller.abort()
		return "new-commit"
	})

	// The lease loss reaches the caller without reporting a failed Topic.
	await expect(
		startScheduledInspections({ now: NOW, signal: controller.signal, reader: repositoryReader }),
	).rejects.toThrow()
	expect(startedTopicIds).toEqual([])
	expect(monitoring.reportError).not.toHaveBeenCalled()
})

test("a sweep that loses its lease after the first start starts nothing for the next Topic", async () => {
	// the lease is lost as the first Topic's Inspection starts
	addDueInspectionRepository("topic-1")
	addDueInspectionRepository("topic-2")
	const leaseController = new AbortController()

	// the start that loses the lease, then the stage's rejection with nothing started after it
	spyOn(startInspectionModule, "startInspection").mockImplementation(async ({ topicId }) => {
		startedTopicIds.push(topicId)
		leaseController.abort()
		return startResult
	})
	await expect(runScheduledInspectionsStage(NOW, leaseController.signal)).rejects.toThrow()
	expect(startedTopicIds).toEqual(["topic-1"])
})
