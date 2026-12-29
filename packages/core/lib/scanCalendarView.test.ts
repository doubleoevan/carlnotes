// what a drop on the calendar does, what a press on an entry opens, and which entries show muted, over the story week
import { describe, expect, test } from "bun:test"
import type { ScanCalendarEntry } from "@carlnotes/contracts/scanCalendar"
import { SCAN_CALENDAR_FORBIDDEN_TEXT, toScheduleRefusalText } from "@carlnotes/contracts/scanCalendarRefusals"
import { QUARTER_HOUR_MINUTES } from "@carlnotes/contracts/scheduleChangeRules"
import { CALENDAR_SNAP_MINUTES } from "@carlnotes/nightshift/components/calendar"
import { toAlreadyRanRefusalText, toPausedRefusalText, toRemainingCountTexts } from "./scanCalendarCopy"
import { type ScanCalendarDropDecision, toDropDecision, toQuarterHour } from "./scanCalendarDrops"
import { toNextScheduledSlotDays } from "./scanCalendarScheduleDraft"
import {
	SCAN_CALENDAR_STORY_ENTRIES,
	SCAN_CALENDAR_STORY_NOW,
	SCAN_CALENDAR_STORY_RESPONSE,
	SCAN_CALENDAR_STORY_TOPICS,
} from "./scanCalendarStories"
import { SCAN_CALENDAR_NO_FILTERS, toCalendarEvent, toFilteredEntries } from "./scanCalendarView"

// the week's entries, and an entry of the story week by its id
const { entries } = SCAN_CALENDAR_STORY_RESPONSE
const toStoryEntry = (id: string): ScanCalendarEntry => {
	const entry = entries.find((storyEntry) => storyEntry.id === id)
	if (!entry) {
		throw new Error(`no story entry ${id}`)
	}
	return entry
}

// a drop of the owned daily Topic's Thursday slot, and of the Team's weekdays Friday slot
const dropDaily = (movedTo: string): ScanCalendarDropDecision =>
	toDropDecision({
		entry: SCAN_CALENDAR_STORY_ENTRIES.scheduled,
		topic: SCAN_CALENDAR_STORY_TOPICS.owned,
		entries,
		movedTo: new Date(movedTo),
		now: SCAN_CALENDAR_STORY_NOW,
	})
const dropWeekdays = (movedTo: string): ScanCalendarDropDecision =>
	toDropDecision({
		entry: toStoryEntry("topic-ai:2026-12-11"),
		topic: SCAN_CALENDAR_STORY_TOPICS.team,
		entries,
		movedTo: new Date(movedTo),
		now: SCAN_CALENDAR_STORY_NOW,
	})

describe("a drop", () => {
	test("inside its own day asks whether it moves the one slot or them all", () => {
		expect(dropDaily("2026-12-10T19:00:00.000Z")).toEqual({ kind: "askMoveChoice" })
	})

	test("on another day, in the past, or of a running Scan is refused, with a reason the toast says", () => {
		// a daily slot keeps its own day
		const otherDay = dropDaily("2026-12-12T19:00:00.000Z")
		expect(otherDay).toEqual({ kind: "refused", text: toScheduleRefusalText("otherDay", "scan") })

		// nothing lands before now, and a running Scan stays where it is
		expect(dropDaily("2026-12-09T16:00:00.000Z").kind).toBe("refused")
		const running = toDropDecision({
			entry: toStoryEntry("scan-3"),
			topic: SCAN_CALENDAR_STORY_TOPICS.owned,
			entries,
			movedTo: new Date("2026-12-09T19:00:00.000Z"),
			now: SCAN_CALENDAR_STORY_NOW,
		})
		expect(running).toEqual({ kind: "refused", text: toScheduleRefusalText("running", "scan") })
	})

	test("on a time of its own day that has passed asks only to move them all", () => {
		const pastTime = toDropDecision({
			entry: SCAN_CALENDAR_STORY_ENTRIES.scheduled,
			topic: SCAN_CALENDAR_STORY_TOPICS.owned,
			entries,
			movedTo: new Date("2026-12-10T15:00:00.000Z"),
			now: new Date("2026-12-10T16:00:00.000Z"),
		})
		expect(pastTime).toEqual({ kind: "confirmMoveAll" })
	})

	test("of a weekdays slot on a weekend moves the one slot", () => {
		expect(dropWeekdays("2026-12-12T15:00:00.000Z")).toEqual({ kind: "moveOne" })
	})

	test("of a weekdays slot on a weekday that already has one is refused", () => {
		expect(dropWeekdays("2026-12-10T13:00:00.000Z").kind).toBe("refused")
	})

	test("of a paused schedule's slot is refused until the Pause is off", () => {
		const paused = toDropDecision({
			entry: SCAN_CALENDAR_STORY_ENTRIES.paused,
			topic: SCAN_CALENDAR_STORY_TOPICS.paused,
			entries,
			movedTo: new Date("2026-12-10T19:00:00.000Z"),
			now: SCAN_CALENDAR_STORY_NOW,
		})
		expect(paused).toEqual({ kind: "refused", text: toPausedRefusalText("scan") })
	})

	test("of a followed Topic's slot or a past brew is refused with its own reason", () => {
		// a follower may not move it
		const followed = toDropDecision({
			entry: SCAN_CALENDAR_STORY_ENTRIES.followed,
			topic: SCAN_CALENDAR_STORY_TOPICS.followed,
			entries,
			movedTo: new Date("2026-12-11T21:00:00.000Z"),
			now: SCAN_CALENDAR_STORY_NOW,
		})
		expect(followed).toEqual({ kind: "refused", text: SCAN_CALENDAR_FORBIDDEN_TEXT })

		// a Scan that already ran stays where it ran
		const pastScan = toDropDecision({
			entry: SCAN_CALENDAR_STORY_ENTRIES.pastScan,
			topic: SCAN_CALENDAR_STORY_TOPICS.owned,
			entries,
			movedTo: new Date("2026-12-10T19:00:00.000Z"),
			now: SCAN_CALENDAR_STORY_NOW,
		})
		expect(pastScan).toEqual({ kind: "refused", text: toAlreadyRanRefusalText("scan") })
	})
})

describe("the next brew's days", () => {
	test("offer the slot's own day and leave out days a move would be refused on", () => {
		// a daily slot may only move within its own day
		const days = toNextScheduledSlotDays({
			entry: SCAN_CALENDAR_STORY_ENTRIES.scheduled,
			topic: SCAN_CALENDAR_STORY_TOPICS.owned,
			entries,
			now: SCAN_CALENDAR_STORY_NOW,
		})
		expect(days.map((day) => day.toDateString())).toEqual([
			new Date(SCAN_CALENDAR_STORY_ENTRIES.scheduled.startsAt).toDateString(),
		])
	})

	test("snaps to the nearest quarter hour", () => {
		expect(toQuarterHour(new Date("2026-12-10T19:07:00.000Z")).toISOString()).toBe("2026-12-10T19:00:00.000Z")
		expect(toQuarterHour(new Date("2026-12-10T19:08:00.000Z")).toISOString()).toBe("2026-12-10T19:15:00.000Z")
	})
})

test("each frequency filter hides the schedules it covers, and an inspection Topic goes by its plan's frequency", () => {
	// the Topics each filter leaves
	const toShownTopicIds = (frequencies: Partial<typeof SCAN_CALENDAR_NO_FILTERS.frequencies>): string[] => [
		...new Set(
			toFilteredEntries(SCAN_CALENDAR_STORY_RESPONSE, {
				...SCAN_CALENDAR_NO_FILTERS,
				frequencies: { ...SCAN_CALENDAR_NO_FILTERS.frequencies, ...frequencies },
			}).map(({ topicId }) => topicId),
		),
	]
	expect(toShownTopicIds({})).toEqual(expect.arrayContaining(["topic-coffee", "topic-ai", "topic-inspection"]))

	// Daily covers daily and weekdays, Weekly covers weekly, and Monthly covers the monthly inspection Topic
	expect(toShownTopicIds({ daily: false })).not.toEqual(expect.arrayContaining(["topic-coffee"]))
	expect(toShownTopicIds({ daily: false })).not.toEqual(expect.arrayContaining(["topic-ai"]))
	expect(toShownTopicIds({ weekly: false })).not.toEqual(expect.arrayContaining(["topic-espresso"]))
	expect(toShownTopicIds({ weekly: false })).toEqual(expect.arrayContaining(["topic-inspection"]))
	expect(toShownTopicIds({ monthly: false })).not.toEqual(expect.arrayContaining(["topic-inspection"]))
})

test("an inspection Topic with no saved frequency goes by the frequency its slots follow", () => {
	// the inspection Topic's repository saves none, so its plan's weekly slots set its filter
	const inspectionTopicIds = (frequencies: Partial<typeof SCAN_CALENDAR_NO_FILTERS.frequencies>): string[] =>
		toFilteredEntries(
			{
				...SCAN_CALENDAR_STORY_RESPONSE,
				topics: SCAN_CALENDAR_STORY_RESPONSE.topics.map((topic) =>
					topic.inspectionKind ? { ...topic, scheduledFrequency: null, slotFrequency: "weekly" } : topic,
				),
			},
			{ ...SCAN_CALENDAR_NO_FILTERS, frequencies: { ...SCAN_CALENDAR_NO_FILTERS.frequencies, ...frequencies } },
		)
			.map(({ topicId }) => topicId)
			.filter((topicId) => topicId === "topic-inspection")
	expect(inspectionTopicIds({ monthly: false })).not.toHaveLength(0)
	expect(inspectionTopicIds({ weekly: false })).toHaveLength(0)
})

test("a past, a paused, and a skipped entry show muted, and an upcoming one does not", () => {
	const isEntryMuted = (entry: ScanCalendarEntry): boolean =>
		toCalendarEvent(entry, null, SCAN_CALENDAR_STORY_NOW).isMuted
	expect(isEntryMuted(SCAN_CALENDAR_STORY_ENTRIES.pastScan)).toBe(true)
	expect(isEntryMuted(SCAN_CALENDAR_STORY_ENTRIES.paused)).toBe(true)
	expect(isEntryMuted(SCAN_CALENDAR_STORY_ENTRIES.skipped)).toBe(true)
	expect(isEntryMuted(SCAN_CALENDAR_STORY_ENTRIES.scheduled)).toBe(false)
})

test("a drop snaps to the quarter hour the move rules allow", () => {
	expect(CALENDAR_SNAP_MINUTES).toBe(QUARTER_HOUR_MINUTES)
})

test("a Skill keeps its Scan actions but filters and counts separately", () => {
	const scan = entries.find((entry) => entry.kind === "scan")!
	const calendar = {
		...SCAN_CALENDAR_STORY_RESPONSE,
		topics: SCAN_CALENDAR_STORY_RESPONSE.topics.map((topic) =>
			topic.id === scan.topicId ? { ...topic, packageSkill: { registry: "npm" as const, name: "hono" } } : topic,
		),
	}
	const only = toFilteredEntries(calendar, {
		...SCAN_CALENDAR_NO_FILTERS,
		kinds: { inspection: false, scan: false, skill: true },
	})
	expect(only.map((row) => row.id)).toContain(scan.id)
	expect(only.every((row) => row.kind === "scan" && row.topicId === scan.topicId)).toBe(true)
	// Preserve the old total when no Skill is present.
	expect(toRemainingCountTexts(3, 1, 1)).toEqual(["2 brews", "1 inspection", "1 Skill"])
	expect(toRemainingCountTexts(3, 0)).toEqual(["3 brews"])
})
