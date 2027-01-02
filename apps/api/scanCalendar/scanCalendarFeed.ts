// the Scan Calendar Feed: one recurring event for each scheduled Topic a user owns or their owning Team lets them edit,
// in the Topic's own time zone, with a skip as an EXDATE and a move of one as an event with a RECURRENCE-ID, written as
// RFC 5545 text

import type { DayOfWeek, WeekOfMonth } from "@carlnotes/contracts/enums"
import { isDailyFrequency } from "@carlnotes/contracts/enums"
import { type ScanSchedule, type ScheduledSlotChange, toScheduledSlots } from "@carlnotes/contracts/scanSchedule"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { DAY_MS, toClockTime, toClockTimeParts } from "@carlnotes/contracts/time"
import { isInspectionTopic, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { isWithinDailyTopicLimit, loadDailyTopicIdsForOwners } from "@carlnotes/db/dailyTopicLimits"
import { topics } from "@carlnotes/db/schema/topics"
import { toOwningTeamEditFilter } from "@carlnotes/db/topicPermissions"
import { appUrl } from "@carlnotes/server/appUrl"
import { and, isNull, sql } from "drizzle-orm"
import { tzlib_get_ical_block } from "timezones-ical-library"
import {
	loadTopicScheduledSlotSchedules,
	SCHEDULE_PAGE_SIZE,
	type TopicScheduledSlotSchedule,
} from "./topicScheduledSlotSchedules"

// how long each event lasts, and how far past a schedule's save its first slot is looked for
const FEED_EVENT_DURATION = "PT15M"
const FIRST_SCHEDULED_SLOT_LOOKAHEAD_MS = 35 * DAY_MS

// the longest line in bytes before it wraps onto the next, which starts with a space
const MAX_LINE_BYTES = 75

// each day's two-letter name in a rule, and each week of a month's number, the last counted from the end
const RRULE_DAY_NAMES: Record<DayOfWeek, string> = {
	// Sunday first, as the week starts in the app
	sunday: "SU",
	monday: "MO",
	tuesday: "TU",
	wednesday: "WE",
	thursday: "TH",
	friday: "FR",
	saturday: "SA",
}
const RRULE_WEEK_NUMBERS: Record<WeekOfMonth, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }

/** A Topic in the feed: its name and page, its schedule with its version, and the moves and skips of its slots. */
export type ScanCalendarFeedTopic = {
	id: string
	name: string
	url: string
	scheduleVersion: number
	schedule: ScanSchedule
	scheduleChanges: ScheduledSlotChange[]
}

/**
 * Returns a user's feed: the scheduled Topics they own or their owning Team lets them edit, leaving out a paused
 * schedule, a push inspection, a paused repository and a daily Topic over its owner's daily topic limit.
 */
export async function loadScanCalendarFeedIcs({ userId, now }: { userId: string; now: Date }): Promise<string> {
	// Exclude paused schedules before reading their changes or daily allowances.
	const filter = and(toOwningTeamEditFilter(userId), isNull(topics.schedulePausedAt)) ?? sql`false`
	const calendar = startFeed(new URL(appUrl()).host, now)
	let afterId: string | undefined
	do {
		const page = await loadTopicScheduledSlotSchedules({ filter, afterId }, now)
		// Render this page before reading another one.
		calendar.append(await toFeedTopics(page))
		afterId = page.length === SCHEDULE_PAGE_SIZE ? page.at(-1)?.topic.id : undefined
	} while (afterId)
	return calendar.finish()
}

// Load allowances only for owners of daily scan Topics on this page.
async function toFeedTopics(
	topicScheduledSlotSchedules: TopicScheduledSlotSchedule[],
): Promise<ScanCalendarFeedTopic[]> {
	const ownerIds = [
		...new Set(
			topicScheduledSlotSchedules.flatMap(({ topic }) =>
				!isInspectionTopic(topic) && isDailyFrequency(topic.frequency) ? [topic.ownerId] : [],
			),
		),
	]
	const dailyTopicIdsByOwner = await loadDailyTopicIdsForOwners(ownerIds)

	// each Topic that will start on a schedule
	return topicScheduledSlotSchedules.flatMap(
		({ topic, schedule, scheduleChanges, inspectionScheduledSlotSchedule }) => {
			// a push inspection, a paused repository and a daily Topic over its owner's limit have no event
			const isLeftOutOfFeed = inspectionScheduledSlotSchedule
				? inspectionScheduledSlotSchedule.isPaused
				: !isWithinDailyTopicLimit(topic, dailyTopicIdsByOwner.get(topic.ownerId))
			if (!schedule || isLeftOutOfFeed) {
				return []
			}

			// the Topic's name, page and schedule
			const { id, name, scheduleVersion } = topic
			return [
				{
					id,
					name: `${toTopicKindDefinition(topic).titlePrefix}${name}`,
					scheduleVersion,
					url: `${appUrl()}${toTopicPath(topic)}`,
					schedule,
					scheduleChanges,
				},
			]
		},
	)
}

/**
 * Returns the feed's text: the calendar, a VTIMEZONE for each time zone its events name, and each Topic's recurring
 * event with the events of its moved slots, every line wrapped and ended with CRLF.
 */
export function toScanCalendarFeedIcs({
	feedTopics,
	host,
	now,
}: {
	feedTopics: ScanCalendarFeedTopic[]
	host: string
	now: Date
}): string {
	const calendar = startFeed(host, now)
	calendar.append(feedTopics)
	return calendar.finish()
}

// Keep only serialized events and one definition of each time zone as schedule pages arrive.
function startFeed(
	host: string,
	now: Date,
): { append: (topics: ScanCalendarFeedTopic[]) => void; finish: () => string } {
	const zones = new Map<string, { vtimezone: string; tzid: string }>()
	const events: string[] = []
	function append(feedTopics: ScanCalendarFeedTopic[]): void {
		for (const feedTopic of feedTopics) {
			const zone = feedTopic.schedule.scheduledTimeZone
			// Resolve each time zone once for the complete feed.
			if (!zones.has(zone)) {
				const block = tzlib_get_ical_block(zone)
				if (Array.isArray(block) && block[0] && block[1]) {
					zones.set(zone, { vtimezone: block[0], tzid: block[1] })
				}
			}

			// Skip a time zone the calendar library cannot describe.
			const tzid = zones.get(zone)?.tzid
			if (tzid) {
				events.push(...toTopicEventLines({ feedTopic, tzid, host, now }))
			}
		}
	}
	function finish(): string {
		// the calendar, its time zones, and its events
		const lines = [
			// the calendar's own properties, read again every hour
			"BEGIN:VCALENDAR",
			"VERSION:2.0",
			"PRODID:-//CarlNotes//Carl's Calendar//EN",
			"CALSCALE:GREGORIAN",
			"METHOD:PUBLISH",
			"X-WR-CALNAME:Carl's Calendar",
			"REFRESH-INTERVAL;VALUE=DURATION:PT1H",
			"X-PUBLISHED-TTL:PT1H",
			// each time zone once, then each Topic's events
			...[...new Set([...zones.values()].map(({ vtimezone }) => vtimezone))].flatMap((block) => block.split("\r\n")),
			...events,
			"END:VCALENDAR",
		]
		return `${lines.map(toWrappedLine).join("\r\n")}\r\n`
	}
	return { append, finish }
}

// one Topic's recurring event from its first slot after its schedule's save, with an EXDATE for each skip, and an event
// for each moved slot
function toTopicEventLines({
	feedTopic: { id, name, url, scheduleVersion, schedule, scheduleChanges },
	tzid,
	host,
	now,
}: {
	feedTopic: ScanCalendarFeedTopic
	tzid: string
	host: string
	now: Date
}): string[] {
	// the first slot the saved schedule names, which the rule repeats from
	const [firstScheduledSlot] = toScheduledSlots({
		schedule,
		scheduleChanges: [],
		from: schedule.scheduleSetAt,
		to: new Date(schedule.scheduleSetAt.getTime() + FIRST_SCHEDULED_SLOT_LOOKAHEAD_MS),
	})
	if (!firstScheduledSlot) {
		return []
	}

	// the lines every event of the Topic shares, and a slot's start in the Topic's time zone
	const sharedLines = [
		`UID:${id}@${host}`,
		`DTSTAMP:${toIcsUtcTime(now)}`,
		`SEQUENCE:${scheduleVersion}`,
		`SUMMARY:${toEscapedText(name)}`,
		`URL:${url}`,
		`DESCRIPTION:${toEscapedText(url)}`,
		`DURATION:${FEED_EVENT_DURATION}`,
	]
	const toTimeZoneStart = (scheduledSlotDate: string): string =>
		`${tzid}:${scheduledSlotDate.replaceAll("-", "")}T${toIcsLocalTime(schedule.scheduledTime)}`

	// the recurring event, with each skip left out
	const skipLines = scheduleChanges
		.filter(
			({ kind, scheduledSlotDate }) => kind === "skip" && scheduledSlotDate >= firstScheduledSlot.scheduledSlotDate,
		)
		.map(({ scheduledSlotDate }) => `EXDATE;${toTimeZoneStart(scheduledSlotDate)}`)
	const recurringEventLines = [
		"BEGIN:VEVENT",
		...sharedLines,
		`DTSTART;${toTimeZoneStart(firstScheduledSlot.scheduledSlotDate)}`,
		`RRULE:${toRecurrenceRule(schedule)}`,
		...skipLines,
		"END:VEVENT",
	]

	// each moved slot, as the recurring event's occurrence at its scheduled start, starting at the move's instant
	const movedEventLines = scheduleChanges.flatMap(({ kind, scheduledSlotDate, movedTo }) =>
		kind === "move" && movedTo && scheduledSlotDate >= firstScheduledSlot.scheduledSlotDate
			? [
					"BEGIN:VEVENT",
					...sharedLines,
					`RECURRENCE-ID;${toTimeZoneStart(scheduledSlotDate)}`,
					`DTSTART:${toIcsUtcTime(movedTo)}`,
					"END:VEVENT",
				]
			: [],
	)
	return [...recurringEventLines, ...movedEventLines]
}

// a schedule's rule: every day, every weekday, its day each week or every other week, or its numbered day each month
function toRecurrenceRule(schedule: ScanSchedule): string {
	const day = RRULE_DAY_NAMES[schedule.scheduledDayOfWeek]
	switch (schedule.frequency) {
		// a slot each day, or each weekday
		case "daily":
			return "FREQ=DAILY"
		case "weekdays":
			return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
		// a slot on its day each week, or on its numbered day each month
		case "weekly":
			return `FREQ=WEEKLY;BYDAY=${day}`
		// a slot on its day every other week, counted from the event's start in a week it runs
		case "biweekly":
			return `FREQ=WEEKLY;INTERVAL=2;BYDAY=${day}`
		case "monthly":
			return `FREQ=MONTHLY;BYDAY=${RRULE_WEEK_NUMBERS[schedule.scheduledWeekOfMonth]}${day}`
	}
}

// a scheduled time as a rule's local time: "09:00" or "09:00:00" reads as 090000
function toIcsLocalTime(scheduledTime: string): string {
	return `${toClockTime(toClockTimeParts(scheduledTime)).replace(":", "")}00`
}

// an instant in UTC as the format writes it: 20261211T220000Z
function toIcsUtcTime(instant: Date): string {
	return `${instant.toISOString().slice(0, 19).replaceAll(/[-:]/g, "")}Z`
}

// the control characters a text value drops: all but tab, line feed and carriage return
// biome-ignore lint/suspicious/noControlCharactersInRegex: the pattern matches control characters on purpose
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

// text with its backslashes, semicolons, commas and line breaks escaped, a lone CR read as a line break, and its
// other control characters dropped
function toEscapedText(text: string): string {
	return text
		.replaceAll(CONTROL_CHARACTER_PATTERN, "")
		.replaceAll(/[\\;,]/g, (match) => `\\${match}`)
		.replaceAll(/\r\n?|\n/g, "\\n")
}

// a line wrapped at 75 bytes, each part after the first starting with a space, never splitting a character
function toWrappedLine(line: string): string {
	// a short line stays as it is
	const encoder = new TextEncoder()
	if (encoder.encode(line).length <= MAX_LINE_BYTES) {
		return line
	}

	// add each character to the current part until the next one would pass the limit, less the space a part after the
	// first starts with
	const parts: string[] = []
	let part = ""
	let partBytes = 0
	for (const character of line) {
		// start a new part if this character would pass the current part's limit
		const characterBytes = encoder.encode(character).length
		const partLimit = parts.length === 0 ? MAX_LINE_BYTES : MAX_LINE_BYTES - 1
		if (partBytes + characterBytes > partLimit) {
			parts.push(part)
			part = ""
			partBytes = 0
		}

		// the character joins the current part
		part += character
		partBytes += characterBytes
	}
	return [...parts, part].join("\r\n ")
}
