// what the calendar tools return: the read's Topics and entries with each start in a time zone, the counts left and the
// estimate in dollars, and the words of a start, a slot date and a write that did not save

import {
	type ScanCalendarEntry,
	type ScanCalendarEntryKind,
	type ScanCalendarResponse,
	type ScanCalendarTopic,
	type ScheduleChangeRefusalReason,
	toRemainingCountsByTopicKind,
	toScanCalendarEntryKind,
} from "@carlnotes/contracts/scanCalendar"
import {
	SCAN_CALENDAR_FAILED_SAVE_TEXT,
	SCAN_CALENDAR_FORBIDDEN_TEXT,
	toScheduleRefusalText,
} from "@carlnotes/contracts/scanCalendarRefusals"
import { toScanCalendarScheduleSentence } from "@carlnotes/contracts/scheduleLabels"
import { toTimeZoneLabel, UTC_TIME_ZONE } from "@carlnotes/contracts/time"
import { toTopicKind } from "@carlnotes/contracts/topicKinds"
import { toUntrustedFence } from "@carlnotes/models/prompts/write"
import type { UnsavedScheduleWrite } from "../scanCalendar/editableScheduledSlots"
import { toDollarText, UNTRUSTED_TEXT_NOTICE } from "./results"

// Keep the tool response finite even when a range has many upcoming starts.
const SCAN_CALENDAR_TOOL_ENTRY_LIMIT = 200

// the lines a write tool says where the page says something else: a slot date with no slot, a time off the quarter
// hour, and a stale read
const NO_SCHEDULED_SLOT_TEXT = "That topic has no brew on that date. Read the calendar for its dates."
const OFF_QUARTER_HOUR_TEXT = "Pick a time on the quarter hour, like 2:00 or 2:15."
const SCHEDULE_CONFLICT_TEXT = "Someone else just changed this schedule. Read the calendar and try again."

/**
 * Returns the read's result: each Topic with its schedule sentence, each entry with its local start and the slot date
 * the writes name, the counts left, and the estimate in dollars. A bound server shows its Topic alone.
 */
export function toReadResult(
	scanCalendar: ScanCalendarResponse,
	timeZone: string | null,
	routeTopicId: string | null,
): Record<string, unknown> {
	const { entries, nextCursor, nextTopicCursor, topics: calendarTopics, estimate } = scanCalendar

	// the Topics the result names, by id, with their names and the Schedule Change authors' fenced as someone's words
	const toFencedText = toUntrustedFence()
	const shownTopics = calendarTopics.filter((topic) => !routeTopicId || topic.id === routeTopicId)
	const topicsById = new Map(shownTopics.map((topic) => [topic.id, topic]))
	const shownEntries = entries.filter((entry) => topicsById.has(entry.topicId))

	// each Topic's schedule in its own time zone, and whether the caller may change it
	const resultTopics = shownTopics.map((topic) => ({
		topicId: topic.id,
		name: toFencedText(topic.name),
		topicKind: toTopicKind(topic),
		packageSkill: topic.packageSkill ?? undefined,
		kind: toScanCalendarResultKind(topic),
		schedule: toScanCalendarScheduleSentence(topic),
		timeZone: topic.scheduledTimeZone,
		canEdit: topic.canEdit,
		nextStartsAt: topic.nextStartsAt,
	}))

	// each entry's start as an instant and in the call's time zone or its Topic's, with who moved or skipped it
	const resultEntries = shownEntries.slice(0, SCAN_CALENDAR_TOOL_ENTRY_LIMIT).map((entry) => {
		const topic = topicsById.get(entry.topicId)
		return {
			topicId: entry.topicId,
			topicName: toFencedText(topic?.name ?? ""),
			topicKind: toTopicKind(topic),
			packageSkill: topic?.packageSkill ?? undefined,
			kind: toScanCalendarResultKind(topic),
			state: entry.state,
			startsAt: entry.startsAt,
			localStart: toStartLabel(new Date(entry.startsAt), timeZone ?? topic?.scheduledTimeZone ?? UTC_TIME_ZONE),
			...toEntryChange(entry, toFencedText),
		}
	})

	// the counts left and the estimate on the Topics the caller pays for, in dollars
	const topicNamesById = new Map(calendarTopics.map((topic) => [topic.id, toFencedText(topic.name)]))
	const remainingCountsByTopicKind = toRemainingCountsByTopicKind(scanCalendar)

	// an agent from before the counts by kind knows Skills and Inspections, and every other Scan is one count for it
	const scansLeftThisMonth = Math.max(0, scanCalendar.scansLeftCount - (scanCalendar.skillsLeftCount ?? 0))
	return {
		notice: UNTRUSTED_TEXT_NOTICE,
		topics: resultTopics,
		entries: resultEntries,
		...(nextCursor ? { nextCursor } : {}),
		...(nextTopicCursor ? { nextTopicCursor } : {}),
		...(shownEntries.length > resultEntries.length ? { moreEntriesNotice: "Name fewer dates to read the rest." } : {}),
		scansLeftThisMonth,
		inspectionsLeftThisMonth: remainingCountsByTopicKind.inspection ?? 0,
		...(remainingCountsByTopicKind.skill ? { skillsLeftThisMonth: remainingCountsByTopicKind.skill } : {}),
		startsLeftThisMonthByTopicKind: remainingCountsByTopicKind,
		estimate: estimate && {
			costSoFar: toDollarText(estimate.monthCostCents),
			forecast: toDollarText(estimate.forecastCents),
			monthEstimate: toDollarText(estimate.monthEstimateCents),
			topics: estimate.topics
				.filter((topicEstimate) => topicsById.has(topicEstimate.topicId))
				.map((topicEstimate) => ({
					topicId: topicEstimate.topicId,
					name: topicNamesById.get(topicEstimate.topicId) ?? "",
					costSoFar: toDollarText(topicEstimate.monthCostCents),
					scheduledLeft: topicEstimate.scheduledLeftCount,
					estimate: toDollarText(topicEstimate.monthEstimateCents),
				})),
		},
	}
}

// the kind field of a Topic and of its entries: "skill" for a Skill, or whether the Topic runs Scans or Inspections.
// a client without topicKind reads this field
function toScanCalendarResultKind(calendarTopic: ScanCalendarTopic | undefined): ScanCalendarEntryKind | "skill" {
	return toTopicKind(calendarTopic) === "skill" ? "skill" : toScanCalendarEntryKind(calendarTopic ?? {})
}

// an entry's slot date, which move_scan and skip_scan name, and who moved or skipped it
function toEntryChange(entry: ScanCalendarEntry, toFencedText: (text: string) => string): Record<string, string> {
	// a past Scan or Inspection has no slot date
	const scheduledSlotDateField: Record<string, string> = entry.scheduledSlotDate
		? { date: entry.scheduledSlotDate }
		: {}
	if (!entry.scheduleChange?.author) {
		return scheduledSlotDateField
	}
	return {
		...scheduledSlotDateField,
		[entry.scheduleChange.kind === "move" ? "movedBy" : "skippedBy"]: toFencedText(
			entry.scheduleChange.author.username,
		),
	}
}

/**
 * Returns why a write did not save, in plain words, with the tool's own lines where a caller can send what the page
 * cannot.
 */
export function toRejectionText(unsavedScheduleWrite: UnsavedScheduleWrite, kind: ScanCalendarEntryKind): string {
	switch (unsavedScheduleWrite.status) {
		// the move rules
		case "refused":
			return toRefusalText(unsavedScheduleWrite.reason, kind)
		case "conflict":
			return SCHEDULE_CONFLICT_TEXT
		// a Topic the caller may see but not change, and one gone since the read
		case "forbidden":
			return SCAN_CALENDAR_FORBIDDEN_TEXT
		default:
			return SCAN_CALENDAR_FAILED_SAVE_TEXT
	}
}

// a refusal's line: a slot date or a time the page's pickers never send, or the page's own line
function toRefusalText(reason: ScheduleChangeRefusalReason, kind: ScanCalendarEntryKind): string {
	if (reason === "noScheduledSlot") {
		return NO_SCHEDULED_SLOT_TEXT
	}
	return reason === "offQuarterHour" ? OFF_QUARTER_HOUR_TEXT : toScheduleRefusalText(reason, kind)
}

/**
 * Returns an instant in a time zone, its date and its time written apart so every runtime joins them alike: "Fri, Dec
 * 11 at 9:00 AM PT".
 */
export function toStartLabel(instant: Date, timeZone: string): string {
	const date = instant.toLocaleDateString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" })
	const time = instant.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" })
	return `${date} at ${time} ${toTimeZoneLabel(timeZone, "short", instant)}`
}

/**
 * Returns a slot date as its day: "Friday, Dec 11".
 */
export function toDateLabel(date: string): string {
	return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
		timeZone: UTC_TIME_ZONE,
		weekday: "long",
		month: "short",
		day: "numeric",
	})
}
