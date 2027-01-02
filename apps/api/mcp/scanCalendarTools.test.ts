// the calendar tools: a visitor reads that an account is needed, the read's range, entries, schedules and estimate,
// a skip, a move of one and of them all, a blocked move, a follower's refusal, and putting a skip back
import { afterEach, beforeEach, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import type { ScanCalendarResponse, ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { SCAN_CALENDAR_FORBIDDEN_TEXT } from "@carlnotes/contracts/scanCalendarRefusals"
import { toTestScanCalendarTopic } from "@carlnotes/contracts/scanCalendarTestFixtures"
import { toJsonCursor } from "../cursors"
import * as scanCalendarRead from "../scanCalendar/scanCalendarRead"
import * as scheduleChangeSaves from "../scanCalendar/scheduleChangeSaves"
import * as scheduleChangeUndo from "../scanCalendar/scheduleChangeUndo"
import * as results from "./results"
import { toResultText, toToolHandler, VISITOR } from "./toolTestFixtures"

// a Monday noon in UTC, the calls' now
const NOW = new Date("2026-12-07T12:00:00Z")

// every test starts at NOW, and puts the clock and the spies back after
beforeEach(() => {
	setSystemTime(NOW)
})
afterEach(() => {
	setSystemTime()
	mock.restore()
})

// the caller's daily Topic in Los Angeles, as the calendar read returns it
const AI_NEWS = toTestScanCalendarTopic({ nextStartsAt: "2026-12-07T17:00:00.000Z" })

// a teammate's weekly Topic the caller may edit and does not pay for
const TEAM_TOPIC: ScanCalendarTopic = {
	...AI_NEWS,
	id: "topic-2",
	name: "Team Digest",
	frequency: "weekly",
	slotFrequency: "weekly",
	scheduledDayOfWeek: "thursday",
}

// the week's read: Monday's Scan, Friday's Scan skipped by maria, the teammate's Thursday, and the estimate on AI News
const SCAN_CALENDAR: ScanCalendarResponse = {
	entries: [
		{
			id: "topic-1:2026-12-07",
			topicId: "topic-1",
			kind: "scan",
			state: "scheduled",
			startsAt: "2026-12-07T17:00:00.000Z",
			scanId: null,
			scheduledSlotDate: "2026-12-07",
			scheduleChange: null,
		},
		{
			id: "topic-1:2026-12-11",
			topicId: "topic-1",
			kind: "scan",
			state: "skipped",
			startsAt: "2026-12-11T17:00:00.000Z",
			scanId: null,
			scheduledSlotDate: "2026-12-11",
			scheduleChange: {
				id: "change-9",
				kind: "skip",
				username: "maria",
				author: { userId: "user-maria", username: "maria", avatarSource: null, avatarVersion: null },
			},
		},
		{
			id: "topic-2:2026-12-10",
			topicId: "topic-2",
			kind: "scan",
			state: "scheduled",
			startsAt: "2026-12-10T17:00:00.000Z",
			scanId: null,
			scheduledSlotDate: "2026-12-10",
			scheduleChange: null,
		},
	],
	topics: [AI_NEWS, TEAM_TOPIC],
	scansLeftCount: 19,
	inspectionsLeftCount: 0,
	estimate: {
		monthCostCents: 420,
		forecastCents: 665,
		monthEstimateCents: 1085,
		topics: [
			{
				topicId: "topic-1",
				monthCostCents: 420,
				scheduledLeftCount: 19,
				monthEstimateCents: 1085,
			},
		],
	},
}

// AI News's row as the writes read it, with the schedule version they name
function stubVisibleTopic(): void {
	spyOn(results, "loadVisibleTopic").mockResolvedValue({
		id: "topic-1",
		name: "AI News",
		inspectionKind: null,
		scheduledTimeZone: "America/Los_Angeles",
		scheduleVersion: 3,
	} as Awaited<ReturnType<typeof results.loadVisibleTopic>>)
}

// the fence around a Topic's name in a result, as text and as JSON writes its line breaks
const FENCE_PATTERN = /<untrusted-data-[\w-]+>\n|\n<\/untrusted-data-[\w-]+>/g
const JSON_FENCE_PATTERN = /<untrusted-data-[\w-]+>\\n|\\n<\/untrusted-data-[\w-]+>/g

// a tool result's structured content, with each Topic name's fence taken off
function toStructuredContent(toolResult: unknown): Record<string, unknown> {
	const { structuredContent } = toolResult as { structuredContent: Record<string, unknown> }
	return JSON.parse(JSON.stringify(structuredContent).replace(JSON_FENCE_PATTERN, ""))
}

// a tool result's text, with each Topic name's fence taken off
function toUnfencedText(toolResult: unknown): string {
	return toResultText(toolResult).replace(FENCE_PATTERN, "")
}

test("a visitor reads that an account is needed from all three, and nothing is read or changed", async () => {
	const readSpy = spyOn(scanCalendarRead, "loadScanCalendar")
	const saveSpy = spyOn(scheduleChangeSaves, "saveScheduleChange")
	const scheduledSlotArguments = { topic_id: "topic-1", date: "2026-12-11" }
	const toolResults = await Promise.all([
		toToolHandler("read_scan_calendar", VISITOR)({}),
		toToolHandler("move_scan", VISITOR)({ ...scheduledSlotArguments, to: "2026-12-11T14:00" }),
		toToolHandler("skip_scan", VISITOR)(scheduledSlotArguments),
	])
	expect(toolResults.map(toResultText)).toEqual([
		results.CONNECT_ACCOUNT_TEXT,
		results.CONNECT_ACCOUNT_TEXT,
		results.CONNECT_ACCOUNT_TEXT,
	])
	expect(readSpy).not.toHaveBeenCalled()
	expect(saveSpy).not.toHaveBeenCalled()
})

test("a read with no dates covers the next seven days, with each start, schedule, skip and the estimate", async () => {
	const readSpy = spyOn(scanCalendarRead, "loadScanCalendar").mockResolvedValue(SCAN_CALENDAR)
	const toolResult = await toToolHandler("read_scan_calendar")({})

	// the page's read from now, for the caller, with the followed Topics off
	expect(readSpy).toHaveBeenCalledWith({
		userId: "user-1",
		from: NOW,
		to: new Date("2026-12-14T12:00:00Z"),
		isFollowedShown: false,
		isToolRead: true,
		now: NOW,
	})

	// each Topic's schedule sentence in its time zone, and each entry's start, with the slot date and who skipped it
	const { topics, entries, scansLeftThisMonth, estimate } = toStructuredContent(toolResult)
	expect(topics).toEqual([
		expect.objectContaining({ topicId: "topic-1", schedule: "Daily at 9:00 AM PT", timeZone: "America/Los_Angeles" }),
		expect.objectContaining({ topicId: "topic-2", schedule: "Weekly on Thursday at 9:00 AM PT", canEdit: true }),
	])
	expect(entries).toEqual([
		expect.objectContaining({ topicName: "AI News", state: "scheduled", localStart: "Mon, Dec 7 at 9:00 AM PT" }),
		expect.objectContaining({ state: "skipped", date: "2026-12-11", skippedBy: "maria" }),
		expect.objectContaining({ topicName: "Team Digest", localStart: "Thu, Dec 10 at 9:00 AM PT" }),
	])
	expect(scansLeftThisMonth).toBe(19)

	// the estimate on AI News alone, which the caller pays for, and no dollars for the teammate's Topic
	expect(estimate).toEqual({
		costSoFar: "$4.20",
		forecast: "$6.65",
		monthEstimate: "$10.85",
		topics: [{ topicId: "topic-1", name: "AI News", costSoFar: "$4.20", scheduledLeft: 19, estimate: "$10.85" }],
	})
})

test("the Scans of Releases count for an agent that reads the older count of Scans too", async () => {
	const remainingCountsByTopicKind = { topic: 7, releases: 1, skill: 4, inspection: 2 }
	spyOn(scanCalendarRead, "loadScanCalendar").mockResolvedValue({
		...SCAN_CALENDAR,
		...{ scansLeftCount: 12, skillsLeftCount: 4, inspectionsLeftCount: 2, remainingCountsByTopicKind },
	})
	expect(toStructuredContent(await toToolHandler("read_scan_calendar")({}))).toMatchObject({
		scansLeftThisMonth: 8,
		skillsLeftThisMonth: 4,
		inspectionsLeftThisMonth: 2,
		startsLeftThisMonthByTopicKind: remainingCountsByTopicKind,
	})
})

test("return and accept the history cursor and reject a malformed one", async () => {
	// Continue the same range from a tied Inspection.
	const boundary = { id: "past-1", kind: "inspection", at: "2026-12-07T09:00:00.000001Z" }
	const cursor = toJsonCursor(boundary)
	const read = spyOn(scanCalendarRead, "loadScanCalendar").mockResolvedValue({
		...SCAN_CALENDAR,
		nextCursor: cursor,
		nextTopicCursor: "editable:topic-2",
	})
	const calendar = toToolHandler("read_scan_calendar")
	expect(toStructuredContent(await calendar({})).nextCursor).toBe(cursor)

	// Refuse bad input before another read.
	await calendar({ cursor, topic_cursor: "editable:topic-1" })
	expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: boundary, topicCursor: "editable:topic-1" }))
	await calendar({ cursor: "invalid" })
	expect(read).toHaveBeenCalledTimes(2)
})

test("named dates read from midnight to the midnight after the last in the call's zone, which the starts use", async () => {
	const readSpy = spyOn(scanCalendarRead, "loadScanCalendar").mockResolvedValue(SCAN_CALENDAR)
	const toolResult = await toToolHandler("read_scan_calendar")({
		from: "2026-12-07",
		to: "2026-12-13",
		time_zone: "America/New_York",
		followed: true,
	})
	expect(readSpy).toHaveBeenCalledWith(
		expect.objectContaining({
			from: new Date("2026-12-07T05:00:00Z"),
			to: new Date("2026-12-14T05:00:00Z"),
			isFollowedShown: true,
		}),
	)
	expect(toStructuredContent(toolResult).entries).toContainEqual(
		expect.objectContaining({ localStart: "Mon, Dec 7 at 12:00 PM ET" }),
	)
})

test("dates that end before they start, run past 62 days, or reach past a year from now read nothing", async () => {
	// each range the read refuses gets the same message
	const readSpy = spyOn(scanCalendarRead, "loadScanCalendar")
	const backwardResult = await toToolHandler("read_scan_calendar")({ from: "2026-12-07", to: "2026-12-01" })
	const longResult = await toToolHandler("read_scan_calendar")({ from: "2026-12-01", to: "2027-03-01" })
	const farResult = await toToolHandler("read_scan_calendar")({ from: "9999-08-01", to: "9999-09-01" })
	expect(toUnfencedText(backwardResult)).toBe(
		"The dates must end on or after they start, cover at most 62 days and fall within a year of today.",
	)
	expect(toUnfencedText(longResult)).toBe(toUnfencedText(backwardResult))
	expect(toUnfencedText(farResult)).toBe(toUnfencedText(backwardResult))
	expect(readSpy).not.toHaveBeenCalled()
})

test("a move to a time that is no instant, or past a year from now, saves nothing", async () => {
	// an offset no time zone has, and a date years away, each get the window message
	stubVisibleTopic()
	const saveSpy = spyOn(scheduleChangeSaves, "saveScheduleChange")
	const badOffsetResult = await toToolHandler("move_scan")({
		topic_id: "topic-1",
		date: "2026-12-11",
		to: "2026-12-11T14:00+99:99",
	})
	const farResult = await toToolHandler("move_scan")({
		topic_id: "topic-1",
		date: "2026-12-11",
		to: "2031-12-11T14:00",
	})
	expect(toUnfencedText(badOffsetResult)).toBe("Pick a date and time within a year of today, like 2026-12-30 14:00.")
	expect(toUnfencedText(farResult)).toBe(toUnfencedText(badOffsetResult))
	expect(saveSpy).not.toHaveBeenCalled()
})

test("skip_scan skips the slot of a date under the version it read", async () => {
	stubVisibleTopic()
	const saveSpy = spyOn(scheduleChangeSaves, "saveScheduleChange").mockResolvedValue({
		status: "saved",
		scheduleChangeId: "change-1",
		scheduleVersion: 4,
	})
	const toolResult = await toToolHandler("skip_scan")({ topic_id: "topic-1", date: "2026-12-11" })
	expect(saveSpy).toHaveBeenCalledWith({
		userId: "user-1",
		topicId: "topic-1",
		payload: { kind: "skip", scheduledSlotDate: "2026-12-11", scheduleVersion: 3 },
	})
	expect(toUnfencedText(toolResult)).toBe("Skipped AI News's brew on Friday, Dec 11.")
	expect(toResultText(toolResult)).toMatch(/^Skipped <untrusted-data-[\w-]+>\nAI News\n<\/untrusted-data-[\w-]+>'s/)
})

test("move_scan moves one slot to a time in the Topic's zone, or to an instant with its offset", async () => {
	stubVisibleTopic()
	const saveSpy = spyOn(scheduleChangeSaves, "saveScheduleChange").mockResolvedValue({
		status: "saved",
		scheduleChangeId: "change-1",
		scheduleVersion: 4,
	})

	// 2:00 PM in Los Angeles
	const toolResult = await toToolHandler("move_scan")({
		topic_id: "topic-1",
		date: "2026-12-11",
		to: "2026-12-11T14:00",
	})
	expect(saveSpy).toHaveBeenLastCalledWith({
		userId: "user-1",
		topicId: "topic-1",
		payload: { kind: "move", scheduledSlotDate: "2026-12-11", movedTo: "2026-12-11T22:00:00.000Z", scheduleVersion: 3 },
	})
	expect(toUnfencedText(toolResult)).toBe("Moved AI News's brew of Friday, Dec 11 to Fri, Dec 11 at 2:00 PM PT.")

	// the same instant named in UTC
	await toToolHandler("move_scan")({ topic_id: "topic-1", date: "2026-12-11", to: "2026-12-11T22:00Z" })
	expect(saveSpy).toHaveBeenLastCalledWith(
		expect.objectContaining({ payload: expect.objectContaining({ movedTo: "2026-12-11T22:00:00.000Z" }) }),
	)
})

test("move_scan with all moves them all from a Thursday at 4:00 PM in the call's zone", async () => {
	stubVisibleTopic()
	const saveSpy = spyOn(scheduleChangeSaves, "saveScheduleChange").mockResolvedValue({
		status: "saved",
		scheduleChangeId: "change-2",
		scheduleVersion: 4,
	})
	const toolResult = await toToolHandler("move_scan")({
		topic_id: "topic-1",
		date: "2026-12-11",
		to: "2026-12-10T16:00",
		all: true,
		time_zone: "America/New_York",
	})
	expect(saveSpy).toHaveBeenCalledWith(
		expect.objectContaining({
			payload: {
				kind: "moveAll",
				scheduledSlotDate: "2026-12-11",
				movedTo: "2026-12-10T21:00:00.000Z",
				timeZone: "America/New_York",
				scheduleVersion: 3,
			},
		}),
	)
	expect(toUnfencedText(toolResult)).toBe("All of AI News's brews moved, from Thu, Dec 10 at 4:00 PM ET on.")
})

test("a refused move, a follower's call and a date with no brew change nothing and say why", async () => {
	stubVisibleTopic()
	const saveSpy = spyOn(scheduleChangeSaves, "saveScheduleChange")
	const moveArguments = { topic_id: "topic-1", date: "2026-12-11", to: "2026-12-12T09:00" }

	// a daily Scan moved to Saturday
	saveSpy.mockResolvedValueOnce({ status: "refused", reason: "otherDay" })
	const blockedResult = await toToolHandler("move_scan")(moveArguments)
	expect(toUnfencedText(blockedResult)).toBe("A daily brew can't be moved to a different day.")
	expect(blockedResult.isError).toBe(true)

	// a follower, and a date the schedule has no slot on
	saveSpy.mockResolvedValueOnce({ status: "forbidden" })
	expect(toUnfencedText(await toToolHandler("skip_scan")({ topic_id: "topic-1", date: "2026-12-11" }))).toBe(
		SCAN_CALENDAR_FORBIDDEN_TEXT,
	)
	saveSpy.mockResolvedValueOnce({ status: "refused", reason: "noScheduledSlot" })
	expect(toUnfencedText(await toToolHandler("move_scan")(moveArguments))).toBe(
		"That topic has no brew on that date. Read the calendar for its dates.",
	)
})

test("skip_scan with restore undoes the slot's skip, and says so if the slot is not skipped", async () => {
	stubVisibleTopic()
	const skipSpy = spyOn(scheduleChangeUndo, "loadSkipScheduleChangeId").mockResolvedValueOnce("change-9")
	const undoSpy = spyOn(scheduleChangeUndo, "undoScheduleChange").mockResolvedValue({
		status: "undone",
		scheduleVersion: 4,
	})
	const scheduledSlotArguments = { topic_id: "topic-1", date: "2026-12-11", restore: true }

	// the skip, undone under the version read
	expect(toUnfencedText(await toToolHandler("skip_scan")(scheduledSlotArguments))).toBe(
		"AI News's brew on Friday, Dec 11 is back.",
	)
	expect(skipSpy).toHaveBeenCalledWith("topic-1", "2026-12-11")
	expect(undoSpy).toHaveBeenCalledWith({
		userId: "user-1",
		topicId: "topic-1",
		scheduleChangeId: "change-9",
		scheduleVersion: 3,
	})

	// a slot with no skip
	skipSpy.mockResolvedValueOnce(null)
	expect(toUnfencedText(await toToolHandler("skip_scan")(scheduledSlotArguments))).toBe("That brew isn't skipped.")
	expect(undoSpy).toHaveBeenCalledTimes(1)
})
