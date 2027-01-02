// the scheduled Inspection Repositories the sweep reads: a due Topic is read once a day, a pending push waits out a
// busy Topic and its cooldown, owners off the plan and Topics not yet due are left out, a manual Inspection moves the
// next scheduled one, and the repositories and their Inspections are read a page of Topics at a time
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as rollout from "@carlnotes/contracts/enums"
import { DAY_MS, MINUTE_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import * as installedReader from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import {
	addDueInspectionRepository,
	type FakeInspection,
	fakeInspections,
	fakeScheduleChanges,
	NOW,
	quietRepositoryIds,
	readRepositoryIds,
	requestInspectionCheck,
	runScheduledInspectionsStage,
	sentQueries,
	setInspectionStartResult,
	startedTopicIds,
	stubScheduledInspectionStage,
	toCommitCheckWrites,
	toFakeRepositoryReader,
} from "./scheduledInspectionsTestFixtures"

// empty fake tables, an owner on the plan unless off-plan, a start that starts, and no admin's pause
beforeEach(stubScheduledInspectionStage)

// put the connection pool and the spies back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the writes that clear a push once its Inspection started
function toPushSettlements(): typeof sentQueries {
	return sentQueries.filter(({ text }) => text.includes('"last_push_inspection_at" = $'))
}

test("a pending push survives a busy Topic and cooldown, then checks the live head despite a recent daily read", async () => {
	// a push kind switched on, with no installation and no dispatch
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	const pendingPush = {
		first: new Date(NOW.getTime() - 16 * MINUTE_MS),
		latest: NOW,
		lastStart: new Date(NOW.getTime() - (24 * 60 - 1) * MINUTE_MS),
	}
	addDueInspectionRepository("topic-1", { push: pendingPush, commitCheckedAt: NOW })
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(toFakeRepositoryReader())
	expect((await runScheduledInspectionsStage()).scheduled).toBe(0)

	// at the end of the cooldown a running manual Inspection still holds the Topic
	const cooldownEndAt = new Date(NOW.getTime() + MINUTE_MS)
	fakeInspections.push({ topicId: "topic-1", trigger: "manual", status: "running", startedAt: NOW, modulePaths: null })
	expect((await runScheduledInspectionsStage(cooldownEndAt)).scheduled).toBe(0)
	expect(readRepositoryIds).toEqual([])
	expect(toPushSettlements()).toHaveLength(0)

	// only a started Inspection clears the pending push and starts a new daily cooldown
	fakeInspections.pop()
	requestInspectionCheck("topic-1")
	setInspectionStartResult({ status: "underWay", inspectionId: "manual-inspection" })
	await runScheduledInspectionsStage(cooldownEndAt)
	expect(toPushSettlements()).toHaveLength(0)

	// a started push Inspection reads the live head and writes no commit check
	setInspectionStartResult({ status: "started", inspectionId: "push-inspection" })
	expect((await runScheduledInspectionsStage(cooldownEndAt)).started).toBe(1)
	expect(readRepositoryIds).toEqual([1, 1])
	expect(toCommitCheckWrites()).toHaveLength(0)

	// one update clears the observed delivery and starts the cooldown at the start time
	const pushSettlements = toPushSettlements()
	expect(pushSettlements).toHaveLength(1)
	expect(pushSettlements[0]?.values).toContain(pendingPush.latest.toISOString())
	expect(pushSettlements[0]?.values).toContain(cooldownEndAt.toISOString())
})

test("a pending push for a kind that is switched off reads and starts nothing", async () => {
	// a push kind switched off
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(false)
	addDueInspectionRepository("topic-1", {
		push: { first: new Date(NOW.getTime() - DAY_MS), latest: NOW, lastStart: null },
	})
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(toFakeRepositoryReader())
	expect(await runScheduledInspectionsStage(new Date(NOW.getTime() + DAY_MS))).toMatchObject({ started: 0 })
	expect(readRepositoryIds).toEqual([])
	expect(startedTopicIds).toEqual([])
})

test("a monthly Tech Stack inspection skips the next weekly slot and checks an unchanged branch next month", async () => {
	// after April's first Monday, only the weekly schedule should start on the 13th
	addDueInspectionRepository("topic-1", { inspectionKind: "upgrades", scheduledFrequency: "monthly" })
	addDueInspectionRepository("topic-2", { inspectionKind: "upgrades", scheduledFrequency: "weekly" })
	for (const inspection of fakeInspections) {
		inspection.startedAt = new Date("2026-04-06T09:00:00Z")
	}
	quietRepositoryIds.add(1)
	expect(await runScheduledInspectionsStage(new Date("2026-04-13T09:00:00Z"))).toMatchObject({ started: 1 })
	expect(startedTopicIds).toEqual(["topic-2"])

	// the next first Monday starts both schedules even without a new commit for the monthly Topic
	await runScheduledInspectionsStage(new Date("2026-05-04T09:00:00Z"))
	expect(startedTopicIds).toContain("topic-1")
})

test("a repository read in the last day is not read again", async () => {
	addDueInspectionRepository("topic-1", { commitCheckedAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000) })
	addDueInspectionRepository("topic-2", { commitCheckedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000) })
	await runScheduledInspectionsStage()
	expect(readRepositoryIds).toEqual([2])
})

test("an owner off the plan and a Topic not yet due are left out, with no read", async () => {
	// an owner who left the plan, and a Topic whose Inspection started after April's first Monday
	addDueInspectionRepository("topic-1", { ownerId: "off-plan" })
	addDueInspectionRepository("topic-2")
	const recentInspection = fakeInspections[1] as FakeInspection
	recentInspection.startedAt = new Date(NOW.getTime() - 3 * DAY_MS)

	// the off-plan owner's Topic is counted due and never read, and topic-2 is not due
	const stageSummary = await runScheduledInspectionsStage()
	expect(stageSummary.scheduled).toBe(1)
	expect(readRepositoryIds).toEqual([])
	expect(startedTopicIds).toEqual([])
})

test("a manual Inspection after the month's first Monday moves the next scheduled one to May's", async () => {
	// a scheduled Inspection 31 days ago and a manual one after April's first Monday
	addDueInspectionRepository("topic-1")
	fakeInspections.push({
		topicId: "topic-1",
		trigger: "manual",
		status: "succeeded",
		startedAt: new Date(NOW.getTime() - 3 * DAY_MS),
		modulePaths: null,
	})

	// not due now, and due on May's first Monday, the 4th, at 9:00
	expect((await runScheduledInspectionsStage()).scheduled).toBe(0)
	await runScheduledInspectionsStage(new Date("2026-05-04T09:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a scheduled Inspection on March's first Monday holds the Topic until April's at its time", async () => {
	addDueInspectionRepository("topic-1")
	const marchScheduledInspection = fakeInspections[0] as FakeInspection
	marchScheduledInspection.startedAt = new Date("2026-03-02T09:00:00Z")

	// not due on April's first Monday before 9:00, and due after it
	expect((await runScheduledInspectionsStage(new Date("2026-04-06T08:30:00Z"))).scheduled).toBe(0)
	await runScheduledInspectionsStage(new Date("2026-04-06T09:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a moved Inspection is due at its new time, and not at its old one", async () => {
	// March's scheduled Inspection, and April's first Monday moved to Wednesday the 8th at 15:00
	addDueInspectionRepository("topic-1")
	Object.assign(fakeInspections[0] as FakeInspection, { startedAt: new Date("2026-03-02T09:00:00Z") })
	fakeScheduleChanges.push({
		topicId: "topic-1",
		kind: "move",
		scheduledSlotDate: "2026-04-06",
		movedTo: new Date("2026-04-08T15:00:00Z"),
	})

	// not due on Monday after 9:00, and due on Wednesday after 15:00
	expect((await runScheduledInspectionsStage(new Date("2026-04-06T09:30:00Z"))).scheduled).toBe(0)
	await runScheduledInspectionsStage(new Date("2026-04-08T15:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a skipped Inspection is not due that month, and the next month's is", async () => {
	// March's scheduled Inspection, and April's first Monday skipped
	addDueInspectionRepository("topic-1")
	Object.assign(fakeInspections[0] as FakeInspection, { startedAt: new Date("2026-03-02T09:00:00Z") })
	fakeScheduleChanges.push({ topicId: "topic-1", kind: "skip", scheduledSlotDate: "2026-04-06", movedTo: null })

	// nothing is due in April, and May's first Monday, the 4th, is due at 9:00
	expect((await runScheduledInspectionsStage(new Date("2026-04-06T09:30:00Z"))).scheduled).toBe(0)
	expect((await runScheduledInspectionsStage(new Date("2026-04-20T09:30:00Z"))).scheduled).toBe(0)
	await runScheduledInspectionsStage(new Date("2026-05-04T09:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a Los Angeles Topic's last Monday at 6:00 PM is due in its own zone, after the UTC month has turned", async () => {
	// October's scheduled Inspection, and a schedule of the last Monday at 6:00 PM in Los Angeles
	addDueInspectionRepository("topic-1", {
		schedule: {
			scheduledTime: "18:00:00",
			scheduledDayOfWeek: "monday",
			scheduledWeekOfMonth: "last",
			scheduledTimeZone: "America/Los_Angeles",
		},
	})
	Object.assign(fakeInspections[0] as FakeInspection, { startedAt: new Date("2026-10-27T01:00:00Z") })

	// 6:30 PM UTC on November 30 is 10:30 AM in Los Angeles, so nothing is due
	expect((await runScheduledInspectionsStage(new Date("2026-11-30T18:30:00Z"))).scheduled).toBe(0)

	// 2:30 AM UTC on December 1 is 6:30 PM on November 30 in Los Angeles, and November's Inspection is due
	await runScheduledInspectionsStage(new Date("2026-12-01T02:30:00Z"))
	expect(startedTopicIds).toEqual(["topic-1"])
})

test("a repository read in the last day asks no plan, and an unread or stale one asks once", async () => {
	// topic-1 was read two hours ago, topic-2 a day and an hour ago, and topic-3 never
	addDueInspectionRepository("topic-1", { commitCheckedAt: new Date(NOW.getTime() - 2 * 60 * 60 * 1000) })
	addDueInspectionRepository("topic-2", { commitCheckedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000) })
	addDueInspectionRepository("topic-3")
	await runScheduledInspectionsStage()

	// Request only the two eligible repositories in a single batch.
	const planRead = spyOn(inspectionPlan, "loadEligibleInspectionTopicIds")
	expect(planRead.mock.calls.map(([repositories]) => repositories.map((row) => row.githubRepositoryId))).toEqual([
		[2, 3],
	])
	expect(inspectionPlan.hasInspectionPlan).not.toHaveBeenCalled()
	expect(readRepositoryIds).toEqual([2, 3])
})

test("a pending push read in the last day still asks the plan once", async () => {
	// a push kind that is switched on, with a daily read an hour ago
	spyOn(rollout, "isInspectionEnabled").mockReturnValue(true)
	addDueInspectionRepository("topic-1", {
		push: { first: new Date(NOW.getTime() - DAY_MS), latest: NOW, lastStart: null },
		commitCheckedAt: NOW,
	})
	spyOn(installedReader, "inspectionRepositoryReader").mockResolvedValue(toFakeRepositoryReader())
	await runScheduledInspectionsStage(new Date(NOW.getTime() + DAY_MS))
	expect(inspectionPlan.loadEligibleInspectionTopicIds).toHaveBeenCalledTimes(1)
})

test("the sweep reads Inspection Repositories and their histories a page of 500 Topics at a time", async () => {
	// 1201 Topics, where only the last page's last one is due
	for (let i = 0; i < 1201; i++) {
		addDueInspectionRepository(`topic-${String(i).padStart(4, "0")}`)
		const lastInspection = fakeInspections.at(-1) as FakeInspection
		lastInspection.startedAt = new Date(NOW.getTime() - (i === 1200 ? 31 : 3) * DAY_MS)
	}
	expect((await runScheduledInspectionsStage()).scheduled).toBe(1)
	expect(startedTopicIds).toEqual(["topic-1200"])

	// three pages of repositories, and each history read binds no more than its page's Topics
	const repositoryReads = sentQueries.filter(({ text }) => text.startsWith('select "topic_repositories"."topic_id"'))
	const historyReadTopicBindCounts = sentQueries
		.filter(({ text }) => text.startsWith('select "newest_inspections"."topic_id"'))
		.map(({ values }) => (values[0] as string[]).length)
	expect(repositoryReads).toHaveLength(3)
	expect(historyReadTopicBindCounts).toEqual([500, 500, 201])
})

test("a later sweep reads only the repositories whose next check has come, with their histories", async () => {
	// one Topic that is due and 600 that are not
	for (let i = 0; i < 601; i++) {
		addDueInspectionRepository(`topic-${String(i).padStart(4, "0")}`)
		const lastInspection = fakeInspections.at(-1) as FakeInspection
		lastInspection.startedAt = new Date(NOW.getTime() - (i === 0 ? 31 : 3) * DAY_MS)
	}
	await runScheduledInspectionsStage()

	// a minute later the due Topic alone is read, though its repository was read within the day
	sentQueries.length = 0
	expect((await runScheduledInspectionsStage(new Date(NOW.getTime() + MINUTE_MS))).scheduled).toBe(0)
	const historyReads = sentQueries.filter(({ text }) => text.startsWith('select "newest_inspections"."topic_id"'))
	expect(historyReads.map(({ values }) => values[0])).toEqual([["topic-0000"]])

	// a write that brings a check forward is read by the next sweep
	requestInspectionCheck("topic-0600")
	sentQueries.length = 0
	await runScheduledInspectionsStage(new Date(NOW.getTime() + 2 * MINUTE_MS))
	const nextHistoryReads = sentQueries.filter(({ text }) => text.startsWith('select "newest_inspections"."topic_id"'))
	expect(nextHistoryReads.map(({ values }) => values[0])).toEqual([["topic-0600"]])
})

test("one sweep inspects 50 due Topics, and the next sweep takes the ones that waited", async () => {
	// 70 due Topics, where every start is refused so each one stays due
	for (let i = 0; i < 70; i++) {
		addDueInspectionRepository(`topic-${String(i).padStart(4, "0")}`)
	}
	expect((await runScheduledInspectionsStage()).scheduled).toBe(50)
	expect(new Set(readRepositoryIds).size).toBe(50)

	// the 20 that waited come next
	expect((await runScheduledInspectionsStage(new Date(NOW.getTime() + MINUTE_MS))).scheduled).toBe(20)
	expect(new Set(readRepositoryIds).size).toBe(70)
})
