// calendar read tests: past Scans and Inspections of any trigger, the upcoming starts of each frequency, a running
// Scan, an Inspection's retry, a skip with who made it, a Topic paused by the daily topic limit, the daily Scans cutoff
// in December 2026, a paused repository, a paused schedule's muted slots, followed Topics read-only and hidden by default, both counts, the month's
// estimate on the Topics the user pays for, and the route's own checks
import { afterEach, beforeEach, expect, type Mock, mock, setSystemTime, spyOn, test } from "bun:test"
import type { ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { toTestScanSchedule } from "@carlnotes/contracts/scanCalendarTestFixtures"
import type { ScanSchedule } from "@carlnotes/contracts/scanSchedule"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as dailyTopicLimits from "@carlnotes/db/dailyTopicLimits"
import * as inspectionEstimates from "@carlnotes/db/inspectionEstimates"
import * as scanEstimates from "@carlnotes/db/scanEstimates"
import * as scheduledScanReads from "@carlnotes/db/scheduledScanReads"
import type { topics } from "@carlnotes/db/schema/topics"
import { toSignedInApp } from "../testSession"
import { loadPastEntries, parseHistoryCursor } from "./calendarHistory"
import { loadScanCalendar } from "./scanCalendarRead"
import { scanCalendarRoute } from "./scanCalendarRoute"
import type { TopicScheduledSlotSchedule } from "./topicScheduledSlotSchedules"
import * as topicScheduledSlotSchedules from "./topicScheduledSlotSchedules"

// Wednesday December 9, 2026 at 10:00 AM in Los Angeles, and a range from December 6 to January 3
const NOW = new Date("2026-12-09T18:00:00Z")
const RANGE_FROM = new Date("2026-12-06T00:00:00Z")
const RANGE_TO = new Date("2027-01-03T00:00:00Z")

// a scan Topic on the calendar with its schedule, owned by the user unless a test names another owner
function toScanTopic(
	id: string,
	schedule: ScanSchedule,
	topic: Partial<typeof topics.$inferSelect> = {},
): TopicScheduledSlotSchedule {
	return {
		topic: {
			id,
			name: id,
			ownerId: "owner-1",
			teamId: null,
			topicKind: "topic",
			inspectionKind: null,
			imageHash: null,
			scheduleVersion: 1,
			...schedule,
			...topic,
		} as typeof topics.$inferSelect,
		schedule,
		scheduleChanges: [],
		inspectionScheduledSlotSchedule: null,
		slotFrequency: schedule.frequency,
	}
}

// a weekly Upgrades Topic that starts each Wednesday at 9:00 UTC on the Enterprise plan, paused or not
function toInspectionTopic(id: string, isPaused: boolean): TopicScheduledSlotSchedule {
	const inspectionSchedule = {
		scheduledFrequency: null,
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "wednesday",
		scheduledWeekOfMonth: "first",
		scheduledTimeZone: "UTC",
	} as const
	return {
		...toScanTopic(id, toTestScanSchedule({ frequency: "weekly", ...inspectionSchedule }), {
			topicKind: "inspection",
			inspectionKind: "upgrades",
		}),
		schedule: null,
		inspectionScheduledSlotSchedule: {
			plan: "enterprise",
			hasInstallation: false,
			inspectionKind: "upgrades",
			schedule: inspectionSchedule,
			isPaused,
			isRepositoryPaused: false,
		},
	}
}

// the daily Topic past the daily Scans cutoff, the weekdays Topic over the daily topic limit, the Team's weekly Topic
// with a running Scan and a skip, the monthly Topic, the Inspection due a retry, and the paused repository
const DAILY = toScanTopic(
	"daily",
	toTestScanSchedule({
		frequency: "daily",
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "monday",
		scheduledTimeZone: "America/Los_Angeles",
	}),
)
const WEEKDAYS = toScanTopic(
	"weekdays",
	toTestScanSchedule({
		frequency: "weekdays",
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "monday",
		scheduledTimeZone: "UTC",
	}),
)
const WEEKLY = {
	...toScanTopic(
		"weekly",
		toTestScanSchedule({
			frequency: "weekly",
			scheduledTime: "09:00:00",
			scheduledDayOfWeek: "wednesday",
			scheduledTimeZone: "UTC",
		}),
		{ ownerId: "owner-2", teamId: "team-1" },
	),
	scheduleChanges: [{ kind: "skip", scheduledSlotDate: "2026-12-16", movedTo: null }],
} satisfies TopicScheduledSlotSchedule
const MONTHLY = toScanTopic(
	"monthly",
	toTestScanSchedule({
		frequency: "monthly",
		scheduledTime: "12:00:00",
		scheduledDayOfWeek: "thursday",
		scheduledWeekOfMonth: "last",
		scheduledTimeZone: "UTC",
	}),
)
const INSPECTION = toInspectionTopic("inspection", false)
const PAUSED_INSPECTION = toInspectionTopic("paused-inspection", true)

// a Topic the user follows, owned by someone else, that scans each Friday at 9:00 UTC
const FOLLOWED = toScanTopic(
	"followed",
	toTestScanSchedule({
		frequency: "weekly",
		scheduledTime: "09:00:00",
		scheduledDayOfWeek: "friday",
		scheduledTimeZone: "UTC",
	}),
	{ ownerId: "owner-3" },
)

// the clock, and the reads the calendar shares with the sweep: the Topics, the daily topic allowance, the recorded
// slots, and the daily Scans cutoff
beforeEach(() => {
	setSystemTime(NOW)
	spyOn(dailyTopicLimits, "loadDailyTopicIdsForOwners").mockResolvedValue(new Map([["owner-1", new Set(["daily"])]]))
	spyOn(scheduledScanReads, "loadRecordedScheduledSlotAts").mockResolvedValue(
		new Map([["daily", [new Date("2026-12-09T17:00:00Z")]]]),
	)
	spyOn(scheduledScanReads, "loadDailyScansCutoffOwnerIds").mockImplementation(
		async ({ ownerIds }) => new Set(ownerIds),
	)

	// each scan Topic's estimate of $0.35 a Scan, and each inspection Topic's existing estimate of $6.00
	spyOn(scanEstimates, "loadScanEstimateCents").mockImplementation(
		async (estimatedTopics) => new Map(estimatedTopics.map(({ id }) => [id, 35])),
	)
	spyOn(inspectionEstimates, "loadInspectionEstimateCentsByTopicId").mockImplementation(
		async (topicIds) => new Map(topicIds.map((id) => [id, 600])),
	)
	stubCalendarDatabase()
})

// the clock and the stubs go back after each test
afterEach(() => {
	setSystemTime()
	mock.restore()
	restoreConnectionPool()
})

// the editable Topics, then the followed Topics if they are read
function stubTopics(
	editableTopics: TopicScheduledSlotSchedule[],
	followedTopics: TopicScheduledSlotSchedule[] = [],
): Mock<typeof topicScheduledSlotSchedules.loadTopicScheduledSlotSchedules> {
	const loadTopicScheduledSlotSchedules = spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedules")
	loadTopicScheduledSlotSchedules.mockResolvedValueOnce(editableTopics).mockResolvedValueOnce(followedTopics)
	return loadTopicScheduledSlotSchedules
}

// the Scans' facts, the latest Inspections, the range's Scans and Inspections, the skip's author, and the Team, by each
// query's text
function stubCalendarDatabase(): void {
	stubConnectionPool(({ text }) => {
		// what the daily Topic and the inspection Topic cost so far this month
		if (text.includes('"uses_free_public_inspection_allowance"')) {
			return [
				["daily", "4.20"],
				["inspection", "12.00"],
			]
		}

		// each scan Topic's last succeeded start, and whether a Scan is running
		if (text.includes("has_running_scan")) {
			return [
				["daily", "2026-12-09T17:00:00.000Z", false],
				["weekly", "2026-12-02T09:00:00.000Z", true],
			]
		}

		// the inspection Topic's failed scheduled Inspection, as its history and as a past entry
		if (text.includes("row_number")) {
			return [["inspection", "scheduled", "failed", "2026-12-09T09:00:00.000Z"]]
		}
		if (text.includes('from "inspections"')) {
			return [["inspection-1", "inspection", "failed", "2026-12-09T09:00:00.000Z", "2026-12-09T09:00:00.000000Z"]]
		}

		// a scheduled Scan that succeeded, a manual one that failed, and the running one
		if (text.includes('from "scans"')) {
			return [
				["scan-1", "daily", "succeeded", "2026-12-09T17:00:00.000Z", "2026-12-09T17:00:00.000000Z"],
				["scan-2", "daily", "failed", "2026-12-07T20:00:00.000Z", "2026-12-07T20:00:00.000000Z"],
				["scan-3", "weekly", "running", "2026-12-09T09:00:00.000Z", "2026-12-09T09:00:00.000000Z"],
			]
		}

		// a teammate's skip
		return text.includes('from "schedule_changes"')
			? [["change-1", "weekly", "skip", "2026-12-16", "user-vienna", "vienna", null, null]]
			: []
	})
}

// the calendar's entries as instants, Topics, and states, in order
async function toEntryLabels(isFollowedShown = false): Promise<string[]> {
	const scanCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown,
		now: NOW,
	})
	return scanCalendar.entries.map(({ startsAt, topicId, state }) => `${startsAt} ${topicId} ${state}`).sort()
}

test("continue tied starts from Scans into Inspections without losing an identical ID", async () => {
	// End page one on the last Scan, with an Inspection at the same microsecond.
	const at = "2026-12-09T09:00:00.000123Z"
	const rows = Array.from({ length: 100 }, (_, i) => [String(i), "daily", "succeeded", at, at])
	const queries = stubConnectionPool(({ text }) =>
		text.includes('from "inspections"') ? [rows[99]] : text.includes("::timestamptz") ? [] : rows,
	)
	const first = await loadPastEntries(["daily"], RANGE_FROM, RANGE_TO)
	expect(first.entries).toHaveLength(100)

	// Include the other table at the boundary, with the same limit on both reads.
	const cursor = parseHistoryCursor(first.nextCursor ?? "")
	expect(cursor).toEqual({ kind: "scan", id: "99", at })
	const last = await loadPastEntries(["daily"], RANGE_FROM, RANGE_TO, cursor ?? undefined)
	expect(last.entries.map((entry) => entry.kind)).toEqual(["inspection"])
	expect(last.nextCursor).toBeNull()
	expect(queries.every((query) => query.values.at(-1) === 101)).toBe(true)
	expect(queries[3]?.text).toContain('"started_at" >=')
})

test("the calendar shows past runs and the starts each sweep will run", async () => {
	stubTopics([DAILY, WEEKDAYS, WEEKLY, MONTHLY, INSPECTION, PAUSED_INSPECTION])
	expect(await toEntryLabels()).toEqual([
		// the Scans and Inspections, whatever started them
		"2026-12-07T20:00:00.000Z daily failed",
		"2026-12-09T09:00:00.000Z inspection failed",
		"2026-12-09T09:00:00.000Z weekly running",
		"2026-12-09T17:00:00.000Z daily succeeded",

		// the Inspection's retry a day later, then its slots
		"2026-12-10T09:00:00.000Z inspection retry",
		"2026-12-16T09:00:00.000Z inspection scheduled",
		"2026-12-16T09:00:00.000Z weekly skipped",

		// past the daily Scans cutoff, the daily Topic scans on the 16th, 23rd, and 30th until the UTC month turns
		"2026-12-16T17:00:00.000Z daily scheduled",
		"2026-12-23T09:00:00.000Z inspection scheduled",
		"2026-12-23T09:00:00.000Z weekly scheduled",
		"2026-12-23T17:00:00.000Z daily scheduled",
		"2026-12-30T09:00:00.000Z inspection scheduled",
		"2026-12-30T09:00:00.000Z weekly scheduled",
		"2026-12-30T17:00:00.000Z daily scheduled",
		"2026-12-31T12:00:00.000Z monthly scheduled",
		"2027-01-01T17:00:00.000Z daily scheduled",
		"2027-01-02T17:00:00.000Z daily scheduled",
	])
})

test("the calendar names a skip's author, each Topic's time as the card saves it, its next start, and the Scans and Inspections left", async () => {
	// the skip names its change and who made it
	stubTopics([DAILY, WEEKDAYS, WEEKLY, MONTHLY, INSPECTION, PAUSED_INSPECTION])
	const scanCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: false,
		now: NOW,
	})
	const skippedEntry = scanCalendar.entries.find(({ state }) => state === "skipped")
	expect(skippedEntry?.scheduleChange).toEqual({
		id: "change-1",
		kind: "skip",
		username: "vienna",
		author: { userId: "user-vienna", username: "vienna", avatarSource: null, avatarVersion: null },
	})

	// each Topic's next start
	const toCalendarTopic = (topicId: string): ScanCalendarTopic | undefined =>
		scanCalendar.topics.find(({ id }) => id === topicId)
	expect(toCalendarTopic("daily")).toMatchObject({
		scheduledTime: "09:00",
		canEdit: true,
		nextStartsAt: "2026-12-16T17:00:00.000Z",
	})
	expect(toCalendarTopic("weekdays")).toMatchObject({ nextStartsAt: null })
	expect(toCalendarTopic("weekly")).toMatchObject({ nextStartsAt: "2026-12-23T09:00:00.000Z" })
	expect(toCalendarTopic("inspection")).toMatchObject({ nextStartsAt: "2026-12-10T09:00:00.000Z" })
	expect(toCalendarTopic("paused-inspection")).toMatchObject({ nextStartsAt: null })

	// three daily Scans, two weekly ones, and one monthly one left in December, and the retry and three Inspections
	expect(scanCalendar.scansLeftCount).toBe(6)
	expect(scanCalendar.inspectionsLeftCount).toBe(4)
})

test("the estimate adds each paid Topic's upcoming starts at its estimate to its cost so far", async () => {
	stubTopics([DAILY, WEEKDAYS, WEEKLY, MONTHLY, INSPECTION, PAUSED_INSPECTION])
	const { estimate } = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: false,
		now: NOW,
	})

	// the daily Topic's three Scans past the cutoff, the paused weekdays Topic's none, the monthly Topic's one, and the
	// inspection Topic's retry and three Inspections at its existing estimate
	expect(estimate?.topics).toEqual([
		{
			topicId: "daily",
			monthCostCents: 420,
			scheduledLeftCount: 3,
			monthEstimateCents: 525,
		},
		{
			topicId: "weekdays",
			monthCostCents: 0,
			scheduledLeftCount: 0,
			monthEstimateCents: 0,
		},
		{
			topicId: "monthly",
			monthCostCents: 0,
			scheduledLeftCount: 1,
			monthEstimateCents: 35,
		},
		{
			topicId: "inspection",
			monthCostCents: 1200,
			scheduledLeftCount: 4,
			monthEstimateCents: 3600,
		},
		{
			topicId: "paused-inspection",
			monthCostCents: 0,
			scheduledLeftCount: 0,
			monthEstimateCents: 0,
		},
	])
	expect(inspectionEstimates.loadInspectionEstimateCentsByTopicId).toHaveBeenCalledWith([
		"inspection",
		"paused-inspection",
	])

	// the totals, with no budget and no overage, and no row for the teammate's weekly Topic
	expect(Object.keys(estimate ?? {}).sort()).toEqual([
		"forecastCents",
		"monthCostCents",
		"monthEstimateCents",
		"topics",
	])
	expect(estimate).toMatchObject({ monthCostCents: 1620, forecastCents: 2540, monthEstimateCents: 4160 })
})

test("a Team member who pays for no Topic gets the count and no estimate", async () => {
	stubTopics([WEEKLY])
	const scanCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: false,
		now: NOW,
	})
	expect(scanCalendar.scansLeftCount).toBe(2)
	expect(scanCalendar.estimate).toBeNull()
})

test("a follower sees that a slot was skipped and never who skipped it", async () => {
	// the weekly Topic's skip, read by a follower
	stubCalendarDatabase()
	stubTopics([], [WEEKLY])
	const scanCalendar = await loadScanCalendar({
		userId: "follower-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: true,
		now: NOW,
	})
	const skippedEntry = scanCalendar.entries.find(({ state }) => state === "skipped")
	expect(skippedEntry?.scheduleChange).toEqual({ id: "change-1", kind: "skip", username: null, author: null })
})

test("a followed Topic is hidden by default and read-only when shown, and its starts are not counted", async () => {
	// hidden by default, with no read of the followed Topics
	const loadTopicScheduledSlotSchedules = stubTopics([MONTHLY], [FOLLOWED])
	const hiddenCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: false,
		now: NOW,
	})
	expect(hiddenCalendar.topics.map(({ id }) => id)).toEqual(["monthly"])
	expect(loadTopicScheduledSlotSchedules).toHaveBeenCalledTimes(1)

	// shown read-only, with its four Friday starts on the calendar and out of the count
	loadTopicScheduledSlotSchedules.mockReset()
	loadTopicScheduledSlotSchedules.mockResolvedValueOnce([MONTHLY]).mockResolvedValueOnce([FOLLOWED])
	const shownCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: true,
		now: NOW,
	})
	expect(shownCalendar.topics.find(({ id }) => id === "followed")).toMatchObject({ canEdit: false })
	expect(shownCalendar.entries.filter(({ topicId }) => topicId === "followed")).toHaveLength(4)
	expect(shownCalendar.scansLeftCount).toBe(1)
})

test("a followed inspection Topic hides whether its owner may pick Weekly or On push", async () => {
	// an Enterprise Scale owner's inspection Topic with the GitHub App, once editable and once followed
	const toScaleInspection = (id: string): TopicScheduledSlotSchedule => {
		const inspectionTopic = toInspectionTopic(id, false)
		const inspectionScheduledSlotSchedule = inspectionTopic.inspectionScheduledSlotSchedule
		return inspectionScheduledSlotSchedule
			? {
					...inspectionTopic,
					inspectionScheduledSlotSchedule: {
						...inspectionScheduledSlotSchedule,
						plan: "enterpriseScale",
						hasInstallation: true,
					},
				}
			: inspectionTopic
	}
	const editableInspection = toScaleInspection("scale-inspection")
	const followedInspection = toScaleInspection("followed-inspection")
	stubTopics([editableInspection], [followedInspection])
	const calendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: true,
		now: NOW,
	})

	// the editor sees both choices, and the follower neither
	const findCalendarTopic = (topicId: string) => calendar.topics.find(({ id }) => id === topicId)
	expect(findCalendarTopic("scale-inspection")).toMatchObject({
		canEdit: true,
		canScheduleWeekly: true,
		canStartOnPush: true,
	})
	expect(findCalendarTopic("followed-inspection")).toMatchObject({
		canEdit: false,
		canScheduleWeekly: false,
		canStartOnPush: false,
	})
})

test("a paused Topic's slots show as paused and count for nothing, and a paused repository's show not at all", async () => {
	// a weekly scan Topic and an inspection Topic paused by their Pause, and an inspection Topic whose repository is paused
	const pausedAt = new Date("2026-12-01T00:00:00Z")
	const pausedScanTopic = toScanTopic(
		"paused-weekly",
		toTestScanSchedule({
			frequency: "weekly",
			scheduledTime: "09:00:00",
			scheduledDayOfWeek: "thursday",
			scheduledTimeZone: "UTC",
		}),
		{ schedulePausedAt: pausedAt },
	)
	// the paused inspection Topic is the one whose scheduled Inspection failed on the 9th, due a retry if it were running
	const pausedInspectionTopic = toInspectionTopic("inspection", true)
	const pausedRepositoryTopic = toInspectionTopic("paused-repository", true)
	stubCalendarDatabase()
	stubTopics([
		{ ...pausedScanTopic, schedule: null },
		{ ...pausedInspectionTopic, topic: { ...pausedInspectionTopic.topic, schedulePausedAt: pausedAt } },
		{
			...pausedRepositoryTopic,
			topic: { ...pausedRepositoryTopic.topic, schedulePausedAt: pausedAt },
			inspectionScheduledSlotSchedule: {
				...(pausedRepositoryTopic.inspectionScheduledSlotSchedule as NonNullable<
					TopicScheduledSlotSchedule["inspectionScheduledSlotSchedule"]
				>),
				isRepositoryPaused: true,
			},
		},
	])
	const scanCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: false,
		now: NOW,
	})

	// the Thursdays and the Wednesdays after today's as paused entries, none for the paused repository, and nothing
	// counted or next
	const toStates = (topicId: string) =>
		scanCalendar.entries.filter((entry) => entry.topicId === topicId).map(({ state }) => state)
	expect(toStates("paused-weekly")).toEqual(["paused", "paused", "paused", "paused"])
	expect(toStates("inspection")).toEqual(["failed", "paused", "paused", "paused"])
	expect(toStates("paused-repository")).toEqual([])

	// no count and no next start
	expect(scanCalendar.scansLeftCount).toBe(0)
	expect(scanCalendar.inspectionsLeftCount).toBe(0)
	expect(scanCalendar.topics.map(({ nextStartsAt }) => nextStartsAt)).toEqual([null, null, null])
})

test("a weekdays Topic within its owner's daily topic limit starts each weekday from the slot owed now", async () => {
	// a teammate's weekdays Topic at 3:00 PM UTC, within their limit and not past the daily Scans cutoff
	const weekdaysTopic = toScanTopic(
		"weekdays-kept",
		toTestScanSchedule({
			frequency: "weekdays",
			scheduledTime: "15:00:00",
			scheduledDayOfWeek: "monday",
			scheduledTimeZone: "UTC",
		}),
		{ ownerId: "owner-2" },
	)
	stubTopics([weekdaysTopic])
	spyOn(dailyTopicLimits, "loadDailyTopicIdsForOwners").mockResolvedValue(
		new Map([["owner-2", new Set(["weekdays-kept"])]]),
	)
	spyOn(scheduledScanReads, "loadDailyScansCutoffOwnerIds").mockResolvedValue(new Set())

	// Wednesday's slot is still due, then each weekday, and never a Saturday or a Sunday
	const scanCalendar = await loadScanCalendar({
		userId: "owner-1",
		from: RANGE_FROM,
		to: RANGE_TO,
		isFollowedShown: false,
		now: NOW,
	})
	const startsAts = scanCalendar.entries
		.filter(({ topicId }) => topicId === "weekdays-kept")
		.map(({ startsAt }) => startsAt)
	expect(startsAts.slice(0, 4)).toEqual([
		"2026-12-09T15:00:00.000Z",
		"2026-12-10T15:00:00.000Z",
		"2026-12-11T15:00:00.000Z",
		"2026-12-14T15:00:00.000Z",
	])
	expect(startsAts).toHaveLength(18)
	expect(startsAts.some((startsAt) => [0, 6].includes(new Date(startsAt).getUTCDay()))).toBe(false)
})

test("the read refuses a signed-out visitor, a range longer than 62 days and one past a year from now", async () => {
	// a visitor gets a 401
	const visitorResponse = await scanCalendarRoute.request(
		`/scan-calendar?from=${RANGE_FROM.toISOString()}&to=${RANGE_TO.toISOString()}`,
	)
	expect(visitorResponse.status).toBe(401)

	// a range of 63 days is refused
	const app = toSignedInApp(scanCalendarRoute, "owner-1")
	const longResponse = await app.request("/scan-calendar?from=2026-12-01T00:00:00.000Z&to=2027-02-02T00:00:00.000Z")
	expect(longResponse.status).toBe(400)

	// a range past a year from now is refused before it projects a slot
	const farResponse = await app.request("/scan-calendar?from=9999-08-01T00:00:00.000Z&to=9999-09-01T00:00:00.000Z")
	expect(farResponse.status).toBe(400)
})
