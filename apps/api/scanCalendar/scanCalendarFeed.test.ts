// scan calendar feed tests, read back through ical.js as a calendar app reads them: the rule for each frequency, the
// monthly numbered days, the time zone with its VTIMEZONE, the same local time across both daylight saving changes of
// 2027, a skip as an EXDATE, a move of one as a RECURRENCE-ID, CRLF line ends, wrapped lines and escaped text, and the
// Topics the feed keeps
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toTestScanSchedule } from "@carlnotes/contracts/scanCalendarTestFixtures"
import type { ScanSchedule, ScheduledSlotChange } from "@carlnotes/contracts/scanSchedule"
import * as dailyTopicLimits from "@carlnotes/db/dailyTopicLimits"
import type { topics } from "@carlnotes/db/schema/topics"
import ICAL from "ical.js"
import { loadScanCalendarFeedIcs, type ScanCalendarFeedTopic, toScanCalendarFeedIcs } from "./scanCalendarFeed"
import type { TopicScheduledSlotSchedule } from "./topicScheduledSlotSchedules"
import * as topicScheduledSlotSchedules from "./topicScheduledSlotSchedules"

// the stubbed reads go back after each test
afterEach(() => {
	mock.restore()
})

// the time the feed is read
const NOW = new Date("2026-12-09T23:00:00Z")

// a daily schedule at 9:00 AM in Los Angeles, saved on Monday December 7, 2026
const DAILY_SCHEDULE = toTestScanSchedule({ scheduleSetAt: new Date("2026-12-07T08:00:00Z") })

// a Topic in the feed with its schedule, its name, and its moves and skips
function toFeedTopic({
	id = "topic-1",
	name = "AI news",
	schedule = {},
	scheduleChanges = [],
}: {
	id?: string
	name?: string
	schedule?: Partial<ScanSchedule>
	scheduleChanges?: ScheduledSlotChange[]
}): ScanCalendarFeedTopic {
	// the Topic's page, at schedule version 4
	const url = `https://carlnotes.com/topics/${id}`
	return { id, name, url, scheduleVersion: 4, schedule: { ...DAILY_SCHEDULE, ...schedule }, scheduleChanges }
}

// the feed's text for some Topics
function toTestFeedIcs(feedTopics: ScanCalendarFeedTopic[]): string {
	return toScanCalendarFeedIcs({ feedTopics, host: "carlnotes.com", now: NOW })
}

// the feed read by ical.js, with each time zone registered, and its events
function toParsedFeed(feedText: string): { calendar: ICAL.Component; events: ICAL.Component[] } {
	const calendar = new ICAL.Component(ICAL.parse(feedText))
	for (const vtimezone of calendar.getAllSubcomponents("vtimezone")) {
		ICAL.TimezoneService.register(vtimezone)
	}
	return { calendar, events: calendar.getAllSubcomponents("vevent") }
}

// the starts of the first occurrences of a Topic's recurring event, with its moved slots applied, until a time
function toOccurrenceStarts(feedText: string, until: Date): Date[] {
	// the recurring event, and each moved slot as its exception
	const { events } = toParsedFeed(feedText)
	const [recurringEvent, ...movedEvents] = events.map((event) => new ICAL.Event(event))
	if (!recurringEvent) {
		return []
	}
	for (const movedEvent of movedEvents) {
		recurringEvent.relateException(movedEvent)
	}

	// each occurrence's start until the time, as a calendar app expands it
	const iterator = recurringEvent.iterator()
	const starts: Date[] = []
	for (let next = iterator.next(); next && next.toJSDate() < until; next = iterator.next()) {
		starts.push(recurringEvent.getOccurrenceDetails(next).startDate.toJSDate())
	}
	return starts
}

// an instant's day and time in Los Angeles: "Fri 9:00 AM"
function toLosAngelesTime(instant: Date): string {
	return instant.toLocaleString("en-US", {
		timeZone: "America/Los_Angeles",
		weekday: "short",
		hour: "numeric",
		minute: "2-digit",
	})
}

test("a weekdays Topic in Los Angeles starts at 09:00 there, with the weekday rule and the zone's VTIMEZONE", () => {
	const { calendar, events } = toParsedFeed(toTestFeedIcs([toFeedTopic({ schedule: { frequency: "weekdays" } })]))
	const [event] = events
	const start = event?.getFirstProperty("dtstart")

	// the start in the time zone, the rule, and the time zone the feed defines
	expect(start?.getParameter("tzid")).toBe("America/Los_Angeles")
	expect(start?.getFirstValue()?.toString()).toBe("2026-12-07T09:00:00")
	expect(event?.getFirstPropertyValue("rrule")?.toString()).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
	expect(calendar.getFirstSubcomponent("vtimezone")?.getFirstPropertyValue("tzid")).toBe("America/Los_Angeles")
})

test("each frequency maps to its rule, with a month's numbered day as 2WE or -1WE", () => {
	// a daily, a weekly, a second Wednesday and a last Wednesday Topic
	const feedText = toTestFeedIcs([
		toFeedTopic({ id: "daily" }),
		toFeedTopic({ id: "weekly", schedule: { frequency: "weekly", scheduledDayOfWeek: "friday" } }),
		toFeedTopic({
			id: "second",
			schedule: { frequency: "monthly", scheduledDayOfWeek: "wednesday", scheduledWeekOfMonth: "second" },
		}),
		toFeedTopic({
			id: "last",
			schedule: { frequency: "monthly", scheduledDayOfWeek: "wednesday", scheduledWeekOfMonth: "last" },
		}),
	])

	// each event's rule, by its Topic
	const rules = toParsedFeed(feedText).events.map((event) => [
		event.getFirstPropertyValue("uid"),
		event.getFirstPropertyValue("rrule")?.toString(),
	])
	expect(rules).toEqual([
		["daily@carlnotes.com", "FREQ=DAILY"],
		["weekly@carlnotes.com", "FREQ=WEEKLY;BYDAY=FR"],
		["second@carlnotes.com", "FREQ=MONTHLY;BYDAY=2WE"],
		["last@carlnotes.com", "FREQ=MONTHLY;BYDAY=-1WE"],
	])
})

test("a biweekly Topic repeats every other week from a start in a week it runs", () => {
	// Monday at 9:00 AM in UTC every other week from the week of Sunday December 13, 2026
	const schedule: Partial<ScanSchedule> = {
		frequency: "biweekly",
		scheduledTime: "09:00:00",
		scheduledTimeZone: "UTC",
		scheduledWeekStart: "2026-12-13",
	}
	const feedText = toTestFeedIcs([toFeedTopic({ schedule })])

	// the rule names every other Monday, and a calendar app expands it to the Topic's own weeks
	const [event] = toParsedFeed(feedText).events
	expect(event?.getFirstPropertyValue("rrule")?.toString()).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")
	const starts = toOccurrenceStarts(feedText, new Date("2027-01-12T00:00:00Z"))
	expect(starts.map((start) => start.toISOString())).toEqual([
		"2026-12-14T09:00:00.000Z",
		"2026-12-28T09:00:00.000Z",
		"2027-01-11T09:00:00.000Z",
	])
})

test("a daily Topic keeps 9:00 AM in Los Angeles across March 14 and November 7, 2027", () => {
	// the week of each change, from a schedule saved the Wednesday before it
	const springFeed = toTestFeedIcs([toFeedTopic({ schedule: { scheduleSetAt: new Date("2027-03-10T20:00:00Z") } })])
	const fallFeed = toTestFeedIcs([toFeedTopic({ schedule: { scheduleSetAt: new Date("2027-11-03T20:00:00Z") } })])
	const springStarts = toOccurrenceStarts(springFeed, new Date("2027-03-18T00:00:00Z"))
	const fallStarts = toOccurrenceStarts(fallFeed, new Date("2027-11-11T00:00:00Z"))

	// every start at 9:00 AM local, while the UTC hour moves with the change
	expect(springStarts.map(toLosAngelesTime)).toEqual([
		"Thu 9:00 AM",
		"Fri 9:00 AM",
		"Sat 9:00 AM",
		"Sun 9:00 AM",
		"Mon 9:00 AM",
		"Tue 9:00 AM",
		"Wed 9:00 AM",
	])
	expect(springStarts[2]?.toISOString()).toBe("2027-03-13T17:00:00.000Z")
	expect(springStarts[3]?.toISOString()).toBe("2027-03-14T16:00:00.000Z")
	expect(fallStarts.map(toLosAngelesTime).every((time) => time.endsWith("9:00 AM"))).toBe(true)
	expect(fallStarts[2]?.toISOString()).toBe("2027-11-06T16:00:00.000Z")
	expect(fallStarts[3]?.toISOString()).toBe("2027-11-07T17:00:00.000Z")
})

test("a skip is an EXDATE and a move of one is a RECURRENCE-ID event at its new start", () => {
	// Friday's slot skipped, and Thursday's moved to 2:00 PM
	const feedText = toTestFeedIcs([
		toFeedTopic({
			scheduleChanges: [
				{ kind: "skip", scheduledSlotDate: "2026-12-11", movedTo: null },
				{ kind: "move", scheduledSlotDate: "2026-12-10", movedTo: new Date("2026-12-10T22:00:00Z") },
			],
		}),
	])
	const [recurringEvent, movedEvent] = toParsedFeed(feedText).events

	// the skip's EXDATE and the move's RECURRENCE-ID at the scheduled starts, in the time zone
	expect(recurringEvent?.getFirstProperty("exdate")?.getFirstValue()?.toString()).toBe("2026-12-11T09:00:00")
	expect(movedEvent?.getFirstPropertyValue("uid")).toBe("topic-1@carlnotes.com")
	expect(movedEvent?.getFirstPropertyValue("recurrence-id")?.toString()).toBe("2026-12-10T09:00:00")

	// a calendar app shows Thursday at 2:00 PM alone and nothing on Friday
	const starts = toOccurrenceStarts(feedText, new Date("2026-12-13T00:00:00Z"))
	expect(starts.map(toLosAngelesTime)).toEqual([
		"Mon 9:00 AM",
		"Tue 9:00 AM",
		"Wed 9:00 AM",
		"Thu 2:00 PM",
		"Sat 9:00 AM",
	])
})

test("every line ends in CRLF and fits in 75 bytes, and a name with a comma and a semicolon reads back exactly", () => {
	// a name the text escapes, and one long enough to wrap, with a multi-byte character near the wrap
	const escapedName = "AI news, weekly; the good parts"
	const longName = `${"Café notes on the espresso machines Carl tested this winter, ".repeat(3)}☕`
	const feedText = toTestFeedIcs([
		toFeedTopic({ id: "escaped", name: escapedName }),
		toFeedTopic({ id: "long", name: longName }),
	])

	// CRLF everywhere, and no physical line past 75 bytes
	expect(feedText.endsWith("\r\n")).toBe(true)
	expect(feedText.replaceAll("\r\n", "")).not.toContain("\n")
	const physicalLines = feedText.split("\r\n")
	expect(physicalLines.every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true)
	expect(physicalLines.some((line) => line.startsWith(" "))).toBe(true)

	// both names read back as they were written
	const summaries = toParsedFeed(feedText).events.map((event) => event.getFirstPropertyValue("summary"))
	expect(summaries).toEqual([escapedName, longName])
})

test("a lone CR in a name reads as a line break and a control character is dropped, so a name adds no line", () => {
	// a name that tries to start a property of its own after a CR
	const feedText = toTestFeedIcs([toFeedTopic({ id: "cr", name: "Weekly\rURL:https://evil.example\u0007" })])
	expect(feedText).not.toContain("\rURL")
	expect(feedText).not.toContain("\u0007")
	const summaries = toParsedFeed(feedText).events.map((event) => event.getFirstPropertyValue("summary"))
	expect(summaries).toEqual(["Weekly\nURL:https://evil.example"])
})

test("a Topic in UTC names the zone the library defines, and the feed holds no cost and no past Scan", () => {
	const feedText = toTestFeedIcs([toFeedTopic({ schedule: { scheduledTimeZone: "UTC" } })])
	const [event] = toParsedFeed(feedText).events

	// the start in Etc/UTC, with only the schedule's own properties
	expect(event?.getFirstProperty("dtstart")?.getParameter("tzid")).toBe("Etc/UTC")
	expect(event?.getFirstPropertyValue("duration")?.toString()).toBe("PT15M")
	expect(event?.getFirstPropertyValue("url")).toBe("https://carlnotes.com/topics/topic-1")
	expect(feedText).not.toContain("$")
})

test("the feed keeps owned and Team Topics and leaves out a push inspection, a paused one and a daily one past the limit", async () => {
	// a Topic's row and its schedule, as the slot schedules read them
	const toTopicScheduledSlotSchedule = (
		id: string,
		schedule: ScanSchedule | null,
		inspectionScheduledSlotSchedule: Partial<
			TopicScheduledSlotSchedule["inspectionScheduledSlotSchedule"]
		> | null = null,
	): TopicScheduledSlotSchedule => ({
		topic: {
			id,
			name: id,
			ownerId: "owner-1",
			frequency: schedule?.frequency ?? "weekly",
			scheduleVersion: 1,
		} as typeof topics.$inferSelect,
		schedule,
		scheduleChanges: [],
		inspectionScheduledSlotSchedule:
			inspectionScheduledSlotSchedule as TopicScheduledSlotSchedule["inspectionScheduledSlotSchedule"],
		slotFrequency: schedule?.frequency ?? null,
	})

	// an owned weekly Topic, a Team's daily Topic inside the limit, a push inspection, a paused inspection, and a daily
	// Topic past the limit
	const weeklySchedule = { ...DAILY_SCHEDULE, frequency: "weekly" } as const
	// Fill page one with paused repositories, then serve the active schedules.
	const firstPage = Array.from({ length: 100 }, (_, i) =>
		toTopicScheduledSlotSchedule("paused-" + i, weeklySchedule, { isPaused: true }),
	)
	const schedulePages = spyOn(topicScheduledSlotSchedules, "loadTopicScheduledSlotSchedules")
		.mockResolvedValueOnce(firstPage)
		.mockResolvedValueOnce([
			toTopicScheduledSlotSchedule("owned-weekly", weeklySchedule),
			toTopicScheduledSlotSchedule("team-daily", DAILY_SCHEDULE),
			toTopicScheduledSlotSchedule("push-inspection", null, { isPaused: false }),
			toTopicScheduledSlotSchedule("paused-inspection", weeklySchedule, { isPaused: true }),
			toTopicScheduledSlotSchedule("daily-past-limit", DAILY_SCHEDULE),
		])
	spyOn(dailyTopicLimits, "loadDailyTopicIdsForOwners").mockResolvedValue(
		new Map([["owner-1", new Set(["team-daily"])]]),
	)

	// two events, each named for its Topic with a link to its page
	const { events } = toParsedFeed(await loadScanCalendarFeedIcs({ userId: "user-1", now: NOW }))
	expect(schedulePages).toHaveBeenLastCalledWith(expect.objectContaining({ afterId: "paused-99" }), NOW)
	expect(events.map((event) => event.getFirstPropertyValue("summary"))).toEqual(["owned-weekly", "team-daily"])
	expect(events.map((event) => String(event.getFirstPropertyValue("url")))).toEqual([
		expect.stringMatching(/\/topics\/owned-weekly\/owned-weekly$/),
		expect.stringMatching(/\/topics\/team-daily\/team-daily$/),
	])
})
