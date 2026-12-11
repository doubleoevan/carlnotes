// the sweep's scheduled Inspections: a due Topic is read once a day, an unchanged commit starts nothing and asks no
// gate, a moved commit or changed module paths start a scheduled Inspection, a refusal for budget sends one notice a
// UTC month, paused repositories, owners off the plan, and Topics not yet due are left out, an admin's pause reads
// nothing, a Topic that throws is reported and passed over, and a lost lease starts nothing after it
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as rollout from "@carlnotes/contracts/enums"
import * as authorization from "@carlnotes/db/authorization"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionRepositoryPause from "@carlnotes/pipeline/inspections/inspectionRepositoryPause"
import * as installedReader from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import type { RepositoryReader } from "@carlnotes/pipeline/inspections/repositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import * as startInspectionModule from "@carlnotes/pipeline/inspections/startInspection"
import * as monitoring from "@carlnotes/server/monitoring"
import { startScheduledInspections } from "./scheduledInspections"

// an Inspection Repository as the fake table holds it
type FakeInspectionRepository = {
	inspectionKind?: "performance" | "upgrades"
	scheduledFrequency?: "weekly" | "monthly"
	topicId: string
	ownerId: string

	// the last read's commit and module paths, when the commit was last checked, and when the budget notice went out
	inspectedCommitSha: string | null
	modulePaths: string[] | null
	commitCheckedAt: Date | null
	budgetNoticeSentAt: Date | null

	// the first and latest pending pushes, and the last push Inspection's start
	push?: { first: Date; latest: Date; lastStart: Date | null }
}

// one of a Topic's Inspections as the fake table holds it
type FakeInspection = {
	topicId: string
	trigger: "scheduled" | "manual" | "creation"
	status: "running" | "succeeded" | "failed"
	startedAt: Date
	modulePaths: string[] | null
}

// the sweep's moment, after April's first Monday, the 6th, at 9:00 UTC, which each fake Topic is scheduled for, a day,
// and the commit a quiet repository's default branch is still at
const NOW = new Date("2026-04-10T12:00:00Z")
const DAY_MS = 24 * 60 * 60 * 1000
const INSPECTED_SHA = "a".repeat(40)

// the fake tables, the repositories each read named, the starts, the notices, and the queries sent
let fakeInspectionRepositories: FakeInspectionRepository[]
let fakeInspections: FakeInspection[]
let readRepositoryIds: number[]
let quietRepositoryIds: Set<number>
let startedTopicIds: string[]
let startResult: startInspectionModule.InspectionStartResult
let noticeDeliveryIds: string[]
let sentQueries: SentQuery[]

// an Inspection Repository due for its scheduled Inspection: its last scheduled one succeeded 31 days ago at the inspected
// commit, with the module paths it still has
function addDueTopic(topicId: string, fields: Partial<FakeInspectionRepository> = {}): void {
	fakeInspectionRepositories.push({
		topicId,
		ownerId: "owner-1",
		inspectedCommitSha: INSPECTED_SHA,
		modulePaths: null,
		commitCheckedAt: null,
		budgetNoticeSentAt: null,
		...fields,
	})
	fakeInspections.push({
		topicId,
		trigger: "scheduled",
		status: "succeeded",
		startedAt: new Date(NOW.getTime() - 31 * DAY_MS),
		modulePaths: null,
	})
}

// the repository id a Topic's fake reads under, from the number in its id
function toRepositoryId(topicId: string): number {
	return Number(topicId.replace(/\D/g, ""))
}

// a reader whose repositories are public, each at a new commit unless it is quiet, recording each metadata read
function toFakeReader(): RepositoryReader {
	const fakeReader = {
		readRepositoryById: async (githubRepositoryId: number) => {
			readRepositoryIds.push(githubRepositoryId)
			return {
				githubRepositoryId,
				githubOwner: "acme",
				githubName: `shop-${githubRepositoryId}`,
				defaultBranch: "main",
				visibility: "public",
				isArchived: false,
				homepage: null,
			}
		},
		readDefaultBranchCommit: async ({ githubName }: { githubName: string }) =>
			quietRepositoryIds.has(toRepositoryId(githubName)) ? INSPECTED_SHA : "b".repeat(40),
	}
	return fakeReader as unknown as RepositoryReader
}

// a fake reader whose metadata read of one repository throws an error
function toReaderFailingFor(failingRepositoryId: number, error: Error): RepositoryReader {
	const fakeReader = toFakeReader()
	const readRepositoryById = fakeReader.readRepositoryById.bind(fakeReader)

	// the one repository throws, and every other reads as before
	fakeReader.readRepositoryById = async (githubRepositoryId) => {
		if (githubRepositoryId === failingRepositoryId) {
			throw error
		}
		return readRepositoryById(githubRepositoryId)
	}
	return fakeReader
}

// the queries of the stage, answered from the fake tables
function answerQuery({ text, values }: SentQuery): unknown[][] {
	// the Inspection Repositories that are not paused, and every Inspection of them
	if (text.startsWith('select "topic_repositories"."topic_id", "topic_repositories"."owner_id"')) {
		return fakeInspectionRepositories.map((inspectionRepository) => [
			...[
				inspectionRepository.topicId,
				inspectionRepository.ownerId,
				inspectionRepository.push ? "security" : (inspectionRepository.inspectionKind ?? "performance"),
				toRepositoryId(inspectionRepository.topicId),
			],
			...[
				inspectionRepository.modulePaths,
				inspectionRepository.inspectedCommitSha,
				inspectionRepository.commitCheckedAt?.toISOString(),
			],
			...["09:00:00", "monday", "first"],
			...(inspectionRepository.push
				? [
						"enterpriseScale",
						"grant-1",
						inspectionRepository.push.first.toISOString(),
						inspectionRepository.push.latest.toISOString(),
						inspectionRepository.push.lastStart?.toISOString() ?? null,
						null,
						false,
					]
				: ["enterprise", null, null, null, null, inspectionRepository.scheduledFrequency ?? null, false]),
		])
	}
	if (text.startsWith('select "topic_id", "trigger"')) {
		return fakeInspections
			.toSorted((left, right) => right.startedAt.getTime() - left.startedAt.getTime())
			.map(({ topicId, trigger, status, startedAt, modulePaths }) => [
				...[topicId, trigger, status, startedAt.toISOString(), modulePaths],
			])
	}

	// the month's notice time, written only if none was written this month, which returns the repository
	if (text.startsWith('update "topic_repositories" set "budget_notice_sent_at"')) {
		const [sentAt, , topicId, monthStart] = values as [string, string, string, string]
		const inspectionRepository = fakeInspectionRepositories.find(
			(fakeInspectionRepository) => fakeInspectionRepository.topicId === topicId,
		)
		const lastSentAt = inspectionRepository?.budgetNoticeSentAt
		if (!inspectionRepository || (lastSentAt && lastSentAt >= new Date(monthStart))) {
			return []
		}

		// the notice time is written and the repository returned
		inspectionRepository.budgetNoticeSentAt = new Date(sentAt)
		return [["acme", "shop"]]
	}
	return []
}

// due Topics on a plan, a commit that moved, a start that starts, and no admin's pause
beforeEach(() => {
	fakeInspectionRepositories = []
	fakeInspections = []
	readRepositoryIds = []
	quietRepositoryIds = new Set()
	startedTopicIds = []

	// a start that starts, and the queries answered from the fake tables
	startResult = { status: "started", inspectionId: "inspection-new" }
	noticeDeliveryIds = []
	sentQueries = stubConnectionPool(answerQuery)

	// the plan, the admin's pause, and the start, each stubbed
	spyOn(authorization, "hasInspectionPlan").mockImplementation(async (userId) => userId !== "off-plan")
	spyOn(startInspectionModule, "isInspectionSwitchedOff").mockResolvedValue(false)
	spyOn(startInspectionModule, "startInspection").mockImplementation(async ({ topicId }) => {
		startedTopicIds.push(topicId)
		return startResult
	})

	// the pause and the notice, recorded
	spyOn(inspectionRepositoryPause, "pauseInspectionRepository").mockResolvedValue(true)
	spyOn(inspectionRepositoryPause, "sendInspectionRepositoryNotice").mockImplementation(async ({ deliveryId }) => {
		noticeDeliveryIds.push(deliveryId)
	})
	spyOn(monitoring, "reportError").mockImplementation(() => {})
})

// put the pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// run the stage at a moment, with a signal that stays live unless a test gives one
function runStage(now = NOW, signal = new AbortController().signal): ReturnType<typeof startScheduledInspections> {
	return startScheduledInspections({ now, signal, reader: toFakeReader() })
}

// the writes of the commit check time
function toCommitCheckWrites(): SentQuery[] {
	return sentQueries.filter(({ text }) => text.startsWith('update "topic_repositories" set "commit_checked_at"'))
}

test("a pending push survives a busy Topic and cooldown, then checks the live head despite a recent daily read", async () => {
	// Simulate an enabled push kind without authorizing an actual installation or dispatching work.
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	const minute = 60_000
	const push = {
		first: new Date(NOW.getTime() - 16 * minute),
		latest: NOW,
		lastStart: new Date(NOW.getTime() - 59 * minute),
	}
	addDueTopic("topic-1", { push, commitCheckedAt: NOW })
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(toFakeReader())
	expect((await runStage()).scheduled).toBe(0)

	// At the end of the cooldown an active manual run still owns the Topic.
	const due = new Date(NOW.getTime() + minute)
	fakeInspections.push({ topicId: "topic-1", trigger: "manual", status: "running", startedAt: NOW, modulePaths: null })
	expect((await runStage(due)).scheduled).toBe(0)
	expect(readRepositoryIds).toEqual([])
	expect(sentQueries.some((query) => query.text.startsWith('update "topic_repositories"'))).toBe(false)

	// Only the admitted start clears the observed delivery and sets a new hourly cooldown.
	fakeInspections.pop()
	startResult = { status: "underWay", inspectionId: "manual-inspection" }
	await runStage(due)
	expect(sentQueries.filter((query) => query.text.startsWith('update "topic_repositories"'))).toHaveLength(0)

	// a started push Inspection reads the live head and writes no commit check
	startResult = { status: "started", inspectionId: "push-inspection" }
	expect((await runStage(due)).started).toBe(1)
	expect(readRepositoryIds).toEqual([1, 1])
	expect(toCommitCheckWrites()).toHaveLength(0)

	// one update clears the observed delivery and starts the cooldown at the start time
	const writes = sentQueries.filter((query) => query.text.startsWith('update "topic_repositories"'))
	expect(writes).toHaveLength(1)
	expect(writes[0]?.text).toContain('"last_push_inspection_at"')
	expect(writes[0]?.values).toContain(push.latest.toISOString())
	expect(writes[0]?.values).toContain(due.toISOString())
})

test("a pending push for a kind that is switched off reads and starts nothing", async () => {
	// Simulate a push kind that a rollback switched off.
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(false)
	addDueTopic("topic-1", { push: { first: new Date(NOW.getTime() - DAY_MS), latest: NOW, lastStart: null } })
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(toFakeReader())
	expect(await runStage(new Date(NOW.getTime() + DAY_MS))).toMatchObject({ started: 0 })
	expect(readRepositoryIds).toEqual([])
	expect(startedTopicIds).toEqual([])
})

test("a moved commit and changed module paths each start a scheduled Inspection", async () => {
	// topic-1's commit moved, and topic-2's commit stayed while an editor picked other module paths
	addDueTopic("topic-1")
	addDueTopic("topic-2", { modulePaths: ["apps/api"] })
	quietRepositoryIds.add(2)
	const summary = await runStage()

	// both start as scheduled Inspections that no user started
	expect(startedTopicIds).toEqual(["topic-1", "topic-2"])
	expect(summary).toMatchObject({ scheduled: 2, started: 2, unchanged: 0 })
	expect(startInspectionModule.startInspection).toHaveBeenCalledWith(
		expect.objectContaining({ topicId: "topic-2", trigger: "scheduled", startedByUserId: null }),
	)
})

test("a monthly Tech Stack inspection skips the next weekly slot and checks an unchanged branch next month", async () => {
	// after April's first Monday, only the weekly schedule should start on the 13th
	addDueTopic("topic-1", { inspectionKind: "upgrades", scheduledFrequency: "monthly" })
	addDueTopic("topic-2", { inspectionKind: "upgrades", scheduledFrequency: "weekly" })
	for (const inspection of fakeInspections) {
		inspection.startedAt = new Date("2026-04-06T09:00:00Z")
	}
	quietRepositoryIds.add(1)
	expect(await runStage(new Date("2026-04-13T09:00:00Z"))).toMatchObject({ started: 1 })
	expect(startedTopicIds).toEqual(["topic-2"])

	// the next first Monday starts both schedules even without a new commit for the monthly Topic
	await runStage(new Date("2026-05-04T09:00:00Z"))
	expect(startedTopicIds).toContain("topic-1")
})

test("a scheduled Tech Stack inspection checks new releases on an unchanged commit", async () => {
	// A weekly package update can arrive without a local commit.
	addDueTopic("topic-1", { inspectionKind: "upgrades" })
	quietRepositoryIds.add(1)
	expect(await runStage()).toMatchObject({ started: 1, unchanged: 0 })
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("an unchanged commit writes the check time, asks no gate, and sends no notice even on a short budget", async () => {
	// a quiet repository whose owner's budget is short
	addDueTopic("topic-1")
	quietRepositoryIds.add(1)
	startResult = { status: "refused", refusal: "short", shortCents: 900 }
	const summary = await runStage()

	// the check time alone, with no start and no notice
	expect(summary).toMatchObject({ scheduled: 1, unchanged: 1, started: 0, skippedForBudget: 0 })
	expect(startedTopicIds).toEqual([])
	expect(noticeDeliveryIds).toEqual([])
	expect(toCommitCheckWrites()).toHaveLength(1)
	expect(sentQueries.some(({ text }) => text.includes('into "inspections"'))).toBe(false)
})

test("a Topic with no succeeded Inspection starts whatever the commit", async () => {
	// its only Inspection failed, so no commit is the inspected one
	addDueTopic("topic-1", { inspectedCommitSha: null })
	const failedInspection = fakeInspections[0] as FakeInspection
	Object.assign(failedInspection, { status: "failed", trigger: "creation" })
	quietRepositoryIds.add(1)
	await runStage()
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a repository read in the last day is not read again", async () => {
	addDueTopic("topic-1", { commitCheckedAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000) })
	addDueTopic("topic-2", { commitCheckedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000) })
	await runStage()
	expect(readRepositoryIds).toEqual([2])
})

test("a refusal for budget sends one notice in a UTC month and the next month's sends its own", async () => {
	// a moved commit and a short budget on three sweeps, each a day apart so the daily read comes again
	addDueTopic("topic-1")
	startResult = { status: "refused", refusal: "short", shortCents: 900 }
	for (const dayOffset of [0, 1, 2]) {
		const summary = await runStage(new Date(NOW.getTime() + dayOffset * DAY_MS))
		expect(summary.skippedForBudget).toBe(1)
	}

	// one notice in April, then May's own
	expect(noticeDeliveryIds).toEqual(["topic-1/budget/2026-04"])
	await runStage(new Date("2026-05-02T12:00:00Z"))
	expect(noticeDeliveryIds).toEqual(["topic-1/budget/2026-04", "topic-1/budget/2026-05"])

	// no Inspection row was written by the skips, and each skip wrote the check time
	expect(sentQueries.some(({ text }) => text.includes('into "inspections"'))).toBe(false)
	expect(toCommitCheckWrites()).toHaveLength(4)
})

test("an owner off the plan and a Topic not yet due are left out, with no read", async () => {
	// an owner who left the plan, and a Topic whose Inspection started after April's first Monday
	addDueTopic("topic-1", { ownerId: "off-plan" })
	addDueTopic("topic-2")
	const recentInspection = fakeInspections[1] as FakeInspection
	recentInspection.startedAt = new Date(NOW.getTime() - 3 * DAY_MS)

	// the off-plan owner's Topic is counted due and never read, and topic-2 is not due
	const summary = await runStage()
	expect(summary.scheduled).toBe(1)
	expect(readRepositoryIds).toEqual([])
	expect(startedTopicIds).toEqual([])
})

test("a manual Inspection after the month's first Monday moves the next scheduled one to May's", async () => {
	// a scheduled Inspection 31 days ago and a manual one after April's first Monday
	addDueTopic("topic-1")
	fakeInspections.push({
		topicId: "topic-1",
		trigger: "manual",
		status: "succeeded",
		startedAt: new Date(NOW.getTime() - 3 * DAY_MS),
		modulePaths: null,
	})

	// not due now, and due on May's first Monday, the 4th, at 9:00
	expect((await runStage()).scheduled).toBe(0)
	await runStage(new Date("2026-05-04T09:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a scheduled Inspection on March's first Monday holds the Topic until April's at its time", async () => {
	addDueTopic("topic-1")
	const marchScheduled = fakeInspections[0] as FakeInspection
	marchScheduled.startedAt = new Date("2026-03-02T09:00:00Z")

	// not due on April's first Monday before 9:00, and due after it
	expect((await runStage(new Date("2026-04-06T08:30:00Z"))).scheduled).toBe(0)
	await runStage(new Date("2026-04-06T09:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a failed scheduled Inspection is started again a day later, and a failed retry waits for the next month", async () => {
	// a scheduled Inspection that failed 25 hours ago
	addDueTopic("topic-1")
	const failedScheduled = fakeInspections[0] as FakeInspection
	Object.assign(failedScheduled, { status: "failed", startedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000) })
	await runStage()
	expect(startedTopicIds).toEqual(["topic-1"])

	// its retry failed too, so two days later nothing is due
	startedTopicIds = []
	fakeInspections.push({ ...failedScheduled, startedAt: new Date(NOW.getTime() - 60 * 60 * 1000) })
	const summary = await runStage(new Date(NOW.getTime() + 2 * DAY_MS))
	expect(summary.scheduled).toBe(0)
	expect(startedTopicIds).toEqual([])
})

test("an admin's pause reads and starts nothing and leaves the Topic scheduled", async () => {
	addDueTopic("topic-1")
	spyOn(startInspectionModule, "isInspectionSwitchedOff").mockResolvedValue(true)
	const summary = await runStage()
	expect(summary.scheduled).toBe(0)
	expect(readRepositoryIds).toEqual([])
	expect(sentQueries).toEqual([])
})

test("a repository that turned private pauses its Inspection Repository and the next Topic goes on", async () => {
	// topic-1's repository reads as not found, which a private one does
	addDueTopic("topic-1")
	addDueTopic("topic-2")
	const reader = toReaderFailingFor(1, new RepositoryReadError("notFound", "not found"))
	const summary = await startScheduledInspections({ now: NOW, signal: new AbortController().signal, reader })

	// the pause for topic-1, and topic-2's start
	expect(inspectionRepositoryPause.pauseInspectionRepository).toHaveBeenCalledWith({
		topicId: "topic-1",
		pauseReason: "unavailable",
	})
	expect(summary).toMatchObject({ paused: 1, started: 1 })
	expect(startedTopicIds).toEqual(["topic-2"])
})

test("a Topic whose read throws is reported and the next Topic goes on", async () => {
	addDueTopic("topic-1")
	addDueTopic("topic-2")
	const reader = toReaderFailingFor(1, new Error("GitHub is down"))
	const summary = await startScheduledInspections({ now: NOW, signal: new AbortController().signal, reader })

	// one failure reported under the Topic, and the next Topic's start
	expect(summary).toMatchObject({ failed: 1, started: 1 })
	expect(monitoring.reportError).toHaveBeenCalledWith(expect.any(Error), "inspection", {
		step: "schedule",
		topicId: "topic-1",
	})
})

test("losing the lease during the commit read stops the last Topic before its inspection starts", async () => {
	// The read finishes after another sweep takes over.
	addDueTopic("topic-1")
	const controller = new AbortController()
	const reader = toFakeReader()
	spyOn(reader, "readDefaultBranchCommit").mockImplementation(async () => {
		controller.abort()
		return "new-commit"
	})

	// The lease loss reaches the caller without reporting a failed Topic.
	await expect(startScheduledInspections({ now: NOW, signal: controller.signal, reader })).rejects.toThrow()
	expect(startedTopicIds).toEqual([])
	expect(monitoring.reportError).not.toHaveBeenCalled()
})

test("a sweep that loses its lease after the first start starts nothing for the next Topic", async () => {
	// the lease is lost as the first Topic's Inspection starts
	addDueTopic("topic-1")
	addDueTopic("topic-2")
	const leaseController = new AbortController()

	// the start that loses the lease, then the stage's rejection with nothing started after it
	spyOn(startInspectionModule, "startInspection").mockImplementation(async ({ topicId }) => {
		startedTopicIds.push(topicId)
		leaseController.abort()
		return startResult
	})
	await expect(runStage(NOW, leaseController.signal)).rejects.toThrow()
	expect(startedTopicIds).toEqual(["topic-1"])
})
