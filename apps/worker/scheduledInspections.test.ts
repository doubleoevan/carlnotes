// the scheduled Inspection sweep tests cover which commits and module paths start a scheduled Inspection, the budget
// notice, the retry of a failed Inspection, a paused or archived repository, a preview with no quote and a lost lease
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import * as inspectionReadPreview from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import * as inspectionRepositoryPause from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import * as startInspectionModule from "@carlnotes/pipeline/inspections/startInspection"
import * as monitoring from "@carlnotes/server/monitoring"
import * as checks from "./scheduledInspectionRepositories"
import { startScheduledInspections } from "./scheduledInspections"
import {
	addDueInspectionRepository,
	type FakeInspection,
	fakeInspections,
	NOW,
	noticeDeliveryIds,
	quietRepositoryIds,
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

test("a failed page read checks each plan separately and isolates a failed owner", async () => {
	// Fail the grouped read and one individual check.
	addDueInspectionRepository("topic-1")
	addDueInspectionRepository("topic-2")
	spyOn(inspectionPlan, "loadEligibleInspectionTopicIds").mockRejectedValueOnce(new Error("plan batch"))
	spyOn(inspectionPlan, "hasInspectionPlan").mockRejectedValueOnce(new Error("owner"))
	const summary = await runScheduledInspectionsStage()

	// Allow the second owner to proceed through the live start.
	expect(inspectionPlan.hasInspectionPlan).toHaveBeenCalledTimes(2)
	expect(summary).toMatchObject({ scheduled: 2, failed: 1, started: 1 })
	expect(startedTopicIds).toEqual(["topic-2"])
})

test("a failed batch of hourly checks reports once and counts all unread Topics", async () => {
	// Fail only the hourly update after the loader has claimed both Topics.
	addDueInspectionRepository("topic-1", { ownerId: "off-plan" })
	addDueInspectionRepository("topic-2", { ownerId: "off-plan" })
	const failure = new Error("write failed")
	// Preserve the loader's initial writes.
	const write = checks.writeNextInspectionChecks
	spyOn(checks, "writeNextInspectionChecks").mockImplementation(async (batch) => {
		if (batch.some((check) => check.nextInspectionCheckAt > NOW)) {
			throw failure
		}
		await write(batch)
	})

	// Count each Topic but send only one report.
	const summary = await runScheduledInspectionsStage()
	expect(summary).toMatchObject({ scheduled: 2, failed: 2, started: 0 })
	expect(monitoring.reportError).toHaveBeenCalledTimes(1)
	expect(monitoring.reportError).toHaveBeenCalledWith(failure, "inspection", { step: "schedule", topicCount: "2" })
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

test("an unchanged commit whose last Inspection missed checks starts a scheduled Inspection that makes them", async () => {
	// the last report is partial, and its read is the baseline
	addDueInspectionRepository("topic-1")
	Object.assign(fakeInspections[0] as FakeInspection, { readReasons: ["first", "incomplete"] })
	quietRepositoryIds.add(1)
	expect(await runScheduledInspectionsStage()).toMatchObject({ started: 1, unchanged: 0 })
	expect(startedTopicIds).toEqual(["topic-1"])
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

test("a scheduled read does not wait for a recording switch", async () => {
	// start the report independently of recording
	addDueInspectionRepository("topic-1")
	const summary = await runScheduledInspectionsStage()
	expect(summary.scheduled).toBe(1)
	expect(startedTopicIds).toEqual(["topic-1"])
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

test("a repository archived after its last Inspection pauses its Inspection Repository as archived", async () => {
	// topic-1's repository reads as archived. topic-2's repository reads as before
	addDueInspectionRepository("topic-1")
	addDueInspectionRepository("topic-2")
	const repositoryReader = toFakeRepositoryReader()
	const readRepositoryById = repositoryReader.readRepositoryById.bind(repositoryReader)
	repositoryReader.readRepositoryById = async (githubRepositoryId) => ({
		...(await readRepositoryById(githubRepositoryId)),
		isArchived: githubRepositoryId === 1,
	})
	const stageSummary = await startScheduledInspections({
		now: NOW,
		signal: new AbortController().signal,
		reader: repositoryReader,
	})

	// the pause for topic-1 with its reason, and topic-2's start
	expect(inspectionRepositoryPause.pauseInspectionRepository).toHaveBeenCalledWith({
		topicId: "topic-1",
		pauseReason: "archived",
	})
	expect(stageSummary).toMatchObject({ paused: 1, started: 1 })
	expect(startedTopicIds).toEqual(["topic-2"])
})

test("a scheduled Inspection whose preview ends with no quote starts nothing and waits for a later sweep", async () => {
	// topic-1 holds a last read. no slot estimates topic-1's large selection in time
	addDueInspectionRepository("topic-1", { hasReadBaseline: true })
	const previewSpy = spyOn(inspectionReadPreview, "previewInspectionRead").mockResolvedValue(null)
	const stageSummary = await runScheduledInspectionsStage()

	// the preview has no user waiting. nothing starts or is counted and no notice is sent
	expect(previewSpy).toHaveBeenCalledWith("topic-1", null, { ownerFull: false })
	expect(startInspectionModule.startInspection).not.toHaveBeenCalled()
	expect(stageSummary).toMatchObject({ scheduled: 1, started: 0, skippedForBudget: 0, failed: 0 })
	expect(noticeDeliveryIds).toEqual([])

	// the next day's sweep estimates the read and starts the read with the estimate's quote
	const inspectionQuote = { topicId: "topic-1", mode: "incremental", reasons: [], estimateCents: 900 }
	previewSpy.mockResolvedValue(inspectionQuote as unknown as inspectionReadPreview.InspectionReadQuote)
	expect(await runScheduledInspectionsStage(new Date(NOW.getTime() + DAY_MS))).toMatchObject({ started: 1 })
	expect(startInspectionModule.startInspection).toHaveBeenCalledWith(
		expect.objectContaining({ quote: inspectionQuote }),
	)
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
