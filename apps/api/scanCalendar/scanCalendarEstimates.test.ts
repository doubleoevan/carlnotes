// a Topic's estimate after each write: a skip, its Undo, a move inside its period, a move of them all, a frequency
// change, a monthly Topic, the daily Scans cutoff, an inspection Topic's existing estimate, and no dollars for a
// teammate who does not pay for the Topic
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { toTestScanSchedule } from "@carlnotes/contracts/scanCalendarTestFixtures"
import type { ScanSchedule, ScheduledSlotChange } from "@carlnotes/contracts/scanSchedule"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as dailyTopicLimits from "@carlnotes/db/dailyTopicLimits"
import * as inspectionEstimates from "@carlnotes/db/inspectionEstimates"
import * as inspectionHistories from "@carlnotes/db/inspectionHistories"
import * as scanEstimates from "@carlnotes/db/scanEstimates"
import * as scheduledScanReads from "@carlnotes/db/scheduledScanReads"
import type { topics } from "@carlnotes/db/schema/topics"
import { loadTopicEstimate } from "./scanCalendarEstimates"
import type { TopicScheduledSlotSchedule } from "./topicScheduledSlotSchedules"
import * as topicScheduledSlotSchedules from "./topicScheduledSlotSchedules"

// Wednesday December 9, 2026 at 10:00 AM in Los Angeles, an hour after that day's 9:00 AM Scan
const NOW = new Date("2026-12-09T18:00:00Z")

// daily at 9:00 AM in Los Angeles, saved long before December
const DAILY = toTestScanSchedule({ scheduledDayOfWeek: "wednesday" })

// the reads the estimate shares with the sweep: today's recorded slot, the daily topic allowance, no cutoff, $0.35 a
// Scan and $6.00 an Inspection, and $4.20 so far this month
beforeEach(() => {
	spyOn(scheduledScanReads, "loadRecordedScheduledSlotAts").mockResolvedValue(
		new Map([["topic-1", [new Date("2026-12-09T17:00:00Z")]]]),
	)
	spyOn(dailyTopicLimits, "loadDailyTopicIdsForOwners").mockResolvedValue(new Map([["owner-1", new Set(["topic-1"])]]))
	spyOn(scheduledScanReads, "loadDailyScansCutoffOwnerIds").mockResolvedValue(new Set())
	spyOn(scanEstimates, "loadScanEstimateCents").mockResolvedValue(new Map([["topic-1", 35]]))
	spyOn(inspectionEstimates, "loadInspectionEstimateCentsByTopicId").mockImplementation(
		async (topicIds) => new Map(topicIds.map((id) => [id, 600])),
	)
	spyOn(inspectionHistories, "loadInspectionHistories").mockResolvedValue(new Map())
	stubConnectionPool(({ text }) => {
		// the cost so far, then the Topic's last start and last succeeded start
		if (text.includes('"uses_free_public_inspection_allowance"')) {
			return [["topic-1", "4.20"]]
		}
		return text.includes("has_running_scan")
			? [["topic-1", "2026-12-09T17:00:00.000Z", "2026-12-09T17:00:00.000Z", false]]
			: []
	})
})

// the stubs go back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

// the Topic as the write left it, owned by the first owner
function stubTopic(
	schedule: ScanSchedule,
	scheduleChanges: ScheduledSlotChange[] = [],
	topic: Partial<typeof topics.$inferSelect> = {},
): void {
	const topicScheduledSlotSchedule: TopicScheduledSlotSchedule = {
		topic: {
			id: "topic-1",
			ownerId: "owner-1",
			inspectionKind: null,
			...schedule,
			...topic,
		} as typeof topics.$inferSelect,
		schedule,
		scheduleChanges,
		inspectionScheduledSlotSchedule: null,
		slotFrequency: schedule.frequency,
	}
	spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedule").mockResolvedValue(topicScheduledSlotSchedule)
}

// the owner's month estimate for the Topic, in cents
async function toMonthEstimateCents(userId = "owner-1"): Promise<number | undefined> {
	return (await loadTopicEstimate({ userId, topicId: "topic-1", now: NOW }))?.monthEstimateCents
}

test("a skip lowers the estimate by one Scan, its Undo puts it back, and a move inside its period changes nothing", async () => {
	// $4.20 so far and the 22 daily Scans from December 10 to 31
	stubTopic(DAILY)
	expect(await loadTopicEstimate({ userId: "owner-1", topicId: "topic-1", now: NOW })).toEqual({
		topicId: "topic-1",
		monthCostCents: 420,
		scheduledLeftCount: 22,
		monthEstimateCents: 1190,
	})

	// Friday's skip, then its Undo
	stubTopic(DAILY, [{ kind: "skip", scheduledSlotDate: "2026-12-11", movedTo: null }])
	expect(await toMonthEstimateCents()).toBe(1155)
	stubTopic(DAILY)
	expect(await toMonthEstimateCents()).toBe(1190)

	// Friday's Scan moved to 2:00 PM that day
	stubTopic(DAILY, [{ kind: "move", scheduledSlotDate: "2026-12-11", movedTo: new Date("2026-12-11T22:00:00Z") }])
	expect(await toMonthEstimateCents()).toBe(1190)
})

test("a move of them all and a frequency change follow the Scans left in the month", async () => {
	// weekly on Wednesdays leaves the 16th, the 23rd, and the 30th, $6.65 less than 22 daily Scans
	const weekly: ScanSchedule = { ...DAILY, frequency: "weekly" }
	stubTopic(weekly, [], { frequency: "weekly" })
	expect(await toMonthEstimateCents()).toBe(525)

	// every Scan moved to Thursdays, saved now, adds the 10th, the 17th, the 24th, and the 31st, one Scan more
	stubTopic({ ...weekly, scheduledDayOfWeek: "thursday", scheduleSetAt: NOW }, [], { frequency: "weekly" })
	expect(await toMonthEstimateCents()).toBe(560)
})

test("a monthly Topic and a daily Topic past the cutoff count only the starts the calendar shows", async () => {
	// the second Wednesday's Scan already ran, so the month holds no other
	stubTopic({ ...DAILY, frequency: "monthly", scheduledWeekOfMonth: "second" }, [], { frequency: "monthly" })
	expect(await toMonthEstimateCents()).toBe(420)

	// past the daily Scans cutoff, the daily Topic scans on the 16th, the 23rd, and the 30th
	spyOn(scheduledScanReads, "loadDailyScansCutoffOwnerIds").mockImplementation(
		async ({ ownerIds }) => new Set(ownerIds),
	)
	stubTopic(DAILY)
	expect(await toMonthEstimateCents()).toBe(525)
})

test("an inspection Topic reads its existing estimate", async () => {
	// a weekly Upgrades Topic on Wednesdays at 9:00 UTC, whose Inspection today already ran
	const inspectionSchedule = {
		scheduledFrequency: null,
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "wednesday",
		scheduledWeekOfMonth: "first",
		scheduledTimeZone: "UTC",
	} as const
	spyOn(inspectionHistories, "loadInspectionHistories").mockResolvedValue(
		new Map([
			["topic-1", [{ trigger: "scheduled", status: "succeeded", startedAt: new Date("2026-12-09T09:00:00Z") }]],
		]),
	)
	spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedule").mockResolvedValue({
		topic: { id: "topic-1", ownerId: "owner-1", inspectionKind: "upgrades" } as typeof topics.$inferSelect,
		schedule: null,
		scheduleChanges: [],
		inspectionScheduledSlotSchedule: {
			plan: "enterprise",
			hasInstallation: false,
			inspectionKind: "upgrades",
			schedule: inspectionSchedule,
			isPaused: false,
			isRepositoryPaused: false,
		},
		slotFrequency: "weekly",
	})

	// the 16th, the 23rd, and the 30th at $6.00 each
	expect(await loadTopicEstimate({ userId: "owner-1", topicId: "topic-1", now: NOW })).toMatchObject({
		scheduledLeftCount: 3,
		monthEstimateCents: 2220,
	})
	expect(inspectionEstimates.loadInspectionEstimateCentsByTopicId).toHaveBeenCalledWith(["topic-1"])
})

test("a teammate who does not pay for the Topic gets no estimate", async () => {
	stubTopic(DAILY, [], { teamId: "team-1" })
	expect(await loadTopicEstimate({ userId: "teammate-1", topicId: "topic-1", now: NOW })).toBeNull()
})
