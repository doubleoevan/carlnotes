// the Scan Calendar's copy, which customer copy calls Carl's Calendar: its title, header, filters, entry states,
// schedule card, move dialog, refusals before a write, toasts, feed and page states, in Carl's voice. The copy calls a
// Scan a "brew", and an Inspection keeps its name. The refusals are in contracts' scanCalendarRefusals.ts and the
// schedule sentence in its scheduleLabels.ts, which the MCP tools say too
import { type ScheduledSlotChangeKind, topicKinds } from "@carlnotes/contracts/enums"
import {
	type ScanCalendarEntry,
	type ScanCalendarEntryKind,
	type ScanCalendarEntryState,
	toRemainingCountsByTopicKind,
} from "@carlnotes/contracts/scanCalendar"
import { toScanCalendarEntryNoun } from "@carlnotes/contracts/scanCalendarRefusals"
import { toInstantTimeLabel } from "@carlnotes/contracts/scheduleLabels"
import { toCountLabel } from "@carlnotes/contracts/text"
import { TOPIC_KIND_DEFINITIONS, type TopicKindFields, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { NewsEventScheduleChange } from "@carlnotes/contracts/topicUpdates"
import type { CalendarView } from "@carlnotes/nightshift/components/calendar"
import { toCentsLabel } from "./labels"

export const SCAN_CALENDAR_TITLE = "Calendar"

// the heading of the card beside the month
export const SCAN_CALENDAR_SCHEDULE_CARD_HEADING = "Edit Carl's Schedule"

// the hint in that card at desktop width until a press loads a Topic. a follower's press shows the schedule alone
export const SCAN_CALENDAR_SCHEDULE_CARD_HINT = "Pick anything on the calendar to see or change its schedule."

// the view switcher, and the header's Today and arrows
export const SCAN_CALENDAR_VIEW_LABELS: Record<CalendarView, string> = { day: "Day", week: "Week", month: "Month" }
export const SCAN_CALENDAR_TODAY_LABEL = "Today"
export const SCAN_CALENDAR_PREVIOUS_LABEL = "Previous"
export const SCAN_CALENDAR_NEXT_LABEL = "Next"

// the Filters menu: its button, the followed Topics, the heading over the frequencies, and the heading over the Topics.
// Each kind of Topic and each frequency shows its own name
export const SCAN_CALENDAR_FILTER_LABELS = {
	menu: "Filters",
	followed: "Followed topics",
	frequency: "Frequency",
	topics: "Topics",
} as const

// the name of the select that picks the Day, Week or Month view
export const SCAN_CALENDAR_VIEW_SELECT_LABEL = "View"

// each entry state's label
const SCAN_CALENDAR_ENTRY_STATE_LABELS: Record<Exclude<ScanCalendarEntryState, "running">, string> = {
	succeeded: "Brewed",
	failed: "Failed",
	scheduled: "Upcoming",
	retry: "Retry",
	skipped: "Skipped",
	paused: "Paused",
}

/** Announce the same running action as the Topic page. */
export function toScanCalendarEntryStateLabel(
	{ state }: Pick<ScanCalendarEntry, "state">,
	topic: TopicKindFields,
): string {
	return state === "running"
		? toTopicKindDefinition(topic).startButton.runningLabel
		: SCAN_CALENDAR_ENTRY_STATE_LABELS[state]
}

// the loading, empty and failed page
export const SCAN_CALENDAR_LOADING_TEXT = "Carl is checking his calendar…"
export const SCAN_CALENDAR_EMPTY_TEXT = "Nothing on the calendar yet. Give Carl a topic and he'll pencil it in."
export const SCAN_CALENDAR_FAILED_TEXT = "Carl couldn't open his calendar."
export const SCAN_CALENDAR_RETRY_LABEL = "Try again"
export const SCAN_CALENDAR_SCAN_NOTE_UNAVAILABLE_TEXT = "Carl couldn't find that brew's note."

// the schedule card's sections, its fields and switches, and a past Scan's note
export const SCAN_CALENDAR_OPEN_SCAN_NOTE_LABEL = "Open brew"
export const SCAN_CALENDAR_DAY_LABEL = "Day"
export const SCAN_CALENDAR_TIME_LABEL = "Time"
export const SCAN_CALENDAR_SKIP_LABEL = "Skip"

// the dialog a drop opens, and a push inspection's refusal
export const SCAN_CALENDAR_MOVE_CHOICE_TITLE = "Update the schedule"
export const SCAN_CALENDAR_PUSH_REFUSAL_TEXT = "This inspection starts on a push, so it has no time to move."

// the Undo action on a toast, and the toast after it
export const SCAN_CALENDAR_UNDO_LABEL = "Undo"
export const SCAN_CALENDAR_UNDONE_TEXT = "Undone."

// a stale write. Any other failure and a refusal are worded in contracts' scanCalendarRefusals.ts
export const SCAN_CALENDAR_CONFLICT_TEXT = "Someone else just changed this schedule. Carl refreshed the calendar."

// the breakdown the header's estimate opens
export const SCAN_CALENDAR_BREAKDOWN_TITLE = "Your topics this month"
export const SCAN_CALENDAR_BREAKDOWN_COLUMNS = {
	topic: "Topic",
	spent: "Spent",
	scheduledLeft: "Brews left",
	estimate: "Estimate",
} as const
export const SCAN_CALENDAR_BREAKDOWN_TOTAL_LABEL = "Total"

// the feed's dialog and its reset confirmation
export const SCAN_CALENDAR_FEED_COPY = {
	button: "Subscribe",
	title: "Add Carl to your Calendar",
	description: "Add this link to Google Calendar, Apple Calendar or Outlook and your brews show up there.",
	copy: "Copy link",
	reset: "Reset link",
	resetTitle: "Reset this link?",
	resetDescription: "The old link stops working, and any calendar using it stops updating.",
	keep: "Keep it",
	loading: "Carl is finding your link…",
	failed: "Carl couldn't find your link. Try again in a bit.",
	copied: "Link copied",
	copyFailed: "The link couldn't be copied. Try again.",
	resetDone: "New link made. The old one stopped working.",
	resetFailed: "The link didn't change. Try again.",
} as const

/**
 * Returns the date over the view and the time zone its times show in: "Friday, December 11, 2026 · Pacific Time", or
 * "12/11/26 · Pacific Time" on a phone. Non-breaking spaces keep the dot with the date and the time zone's name whole,
 * so a narrow row wraps the label only between the two.
 */
export function toViewDateLabel(date: Date, timeZoneLabel: string, isPhone: boolean): string {
	const dateLabel = date.toLocaleDateString(
		"en-US",
		isPhone
			? { month: "numeric", day: "numeric", year: "2-digit" }
			: { weekday: "long", month: "long", day: "numeric", year: "numeric" },
	)
	return `${dateLabel}\u00a0· ${timeZoneLabel.replaceAll(" ", "\u00a0")}`
}

/**
 * Returns the schedule card's counts, one for each kind of Topic, as "21 brews", "2 inspections" and "1 Skill".
 * A kind with nothing left has no text, but the ordinary Topics always have theirs.
 */
export function toRemainingCountTexts(scanCalendar: Parameters<typeof toRemainingCountsByTopicKind>[0]): string[] {
	const remainingCountsByTopicKind = toRemainingCountsByTopicKind(scanCalendar)
	return topicKinds
		.filter((topicKind) => topicKind === "topic" || remainingCountsByTopicKind[topicKind])
		.map((topicKind) =>
			toCountLabel(remainingCountsByTopicKind[topicKind] ?? 0, TOPIC_KIND_DEFINITIONS[topicKind].calendarCountNoun),
		)
}

/**
 * Returns a month's estimate, for the card's total and for its Topic's row: "$10.85 this month".
 */
export function toMonthEstimateLabel(monthEstimateCents: number): string {
	return `${toCentsLabel(monthEstimateCents)} this month`
}

/**
 * Returns the toast's line for a change in the estimate of a cent or more, or null: "About $0.35 less this month."
 */
export function toEstimateChangeLine(beforeCents: number | null, afterCents: number | null): string | null {
	// a user who pays for neither side sees no dollars, and a change under a cent reads as none
	if (beforeCents === null || afterCents === null || Math.abs(afterCents - beforeCents) < 1) {
		return null
	}
	const direction = afterCents < beforeCents ? "less" : "more"
	return `About ${toCentsLabel(Math.abs(afterCents - beforeCents))} ${direction} this month.`
}

/**
 * Returns the line under a paused schedule: "Carl won't start a brew until you turn this off."
 */
export function toPausedText(kind: ScanCalendarEntryKind): string {
	return `Carl won't start a ${toScanCalendarEntryNoun(kind)} until you turn this off.`
}

/**
 * Returns a slot's name, which the drop dialog's choice that moves the one slot also reads: "Next brew" for the
 * Topic's next, and "This brew" for a later one.
 */
export function toScheduledSlotHeading(kind: ScanCalendarEntryKind, isNext: boolean): string {
	return `${isNext ? "Next" : "This"} ${toScanCalendarEntryNoun(kind)}`
}

/**
 * Returns a day the card offers a slot's move: "Fri, Dec 11".
 */
export function toScheduledSlotDayLabel(day: Date): string {
	return day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
}

/**
 * Returns the drop dialog's question: "Move the next brew to Friday at 2:00 PM or all brews for this topic?", or "this
 * brew" for a later slot
 */
export function toMoveChoiceText(kind: ScanCalendarEntryKind, isNext: boolean, movedTo: Date): string {
	const noun = toScanCalendarEntryNoun(kind)
	return `Move ${isNext ? "the next" : "this"} ${noun} to ${toDayAndTimeLabel(movedTo)} or all ${noun}s for this topic?`
}

/**
 * Returns the drop dialog's question for a time that has passed, which only a move of them all can use: "That time has
 * passed. Move all future brews for this topic to Tuesday at 12:30 PM?"
 */
export function toPastMoveAllText(kind: ScanCalendarEntryKind, movedTo: Date): string {
	return `That time has passed. Move all future ${toScanCalendarEntryNoun(kind)}s for this topic to ${toDayAndTimeLabel(movedTo)}?`
}

/**
 * Returns the drop dialog's choice that moves every slot: "All brews".
 */
export function toMoveAllLabel(kind: ScanCalendarEntryKind): string {
	return `All ${toScanCalendarEntryNoun(kind)}s`
}

/**
 * Returns the toast a drop of a Scan or Inspection that already ran gets.
 */
export function toAlreadyRanRefusalText(kind: ScanCalendarEntryKind): string {
	return `That ${toScanCalendarEntryNoun(kind)} already ran.`
}

/**
 * Returns the toast a drop of a retry gets, which Carl starts on his own.
 */
export function toRetryRefusalText(kind: ScanCalendarEntryKind): string {
	return `Carl retries this ${toScanCalendarEntryNoun(kind)} on his own, so it stays put.`
}

/**
 * Returns the toast a drop of a skipped slot gets.
 */
export function toSkippedRefusalText(kind: ScanCalendarEntryKind): string {
	return `This ${toScanCalendarEntryNoun(kind)} is skipped. Turn off Skip to move it.`
}

/**
 * Returns the toast a drop of a paused schedule's slot gets.
 */
export function toPausedRefusalText(kind: ScanCalendarEntryKind): string {
	return `This ${toScanCalendarEntryNoun(kind)} is paused. Unpause it to move it.`
}

/**
 * Returns the label of a schedule's pause switch: "Paused" while it is on, and "Pause" while it is off.
 */
export function toSchedulePauseLabel(isSchedulePaused: boolean): string {
	return isSchedulePaused ? "Paused" : "Pause"
}

/**
 * Returns who made a move or a skip: "Moved by maria".
 */
export function toScheduleChangeAuthorLabel(kind: ScheduledSlotChangeKind, username: string): string {
	return `${toScheduleChangeAuthorPrefix(kind)} ${username}`
}

/**
 * Returns the words before the avatar and username of who made a move or a skip: "Moved by".
 */
export function toScheduleChangeAuthorPrefix(kind: ScheduledSlotChangeKind): string {
	return `${kind === "move" ? "Moved" : "Skipped"} by`
}

/**
 * Returns the toast after a move of one: "Moved to Friday at 2:00 PM."
 */
export function toMovedToastText(movedTo: Date): string {
	return `Moved to ${toDayAndTimeLabel(movedTo)}.`
}

/**
 * Returns the toasts after a move of them all, "Moved future brews.", and a save that paused the schedule, "Paused
 * brews."
 */
export function toMovedAllToastText(kind: ScanCalendarEntryKind): string {
	return `Moved future ${toScanCalendarEntryNoun(kind)}s.`
}
export function toPausedToastText(kind: ScanCalendarEntryKind): string {
	return `Paused ${toScanCalendarEntryNoun(kind)}s.`
}

/**
 * Returns the toast after a skip: "Skipped Friday's brew."
 */
export function toSkippedToastText(kind: ScanCalendarEntryKind, startsAt: Date): string {
	return `Skipped ${toWeekdayLabel(startsAt)}'s ${toScanCalendarEntryNoun(kind)}.`
}

/**
 * Returns a Schedule Change's line in the news: "maria moved AI News's brew to Friday at 2:00 PM" on the device's
 * clock, "maria skipped AI News's Friday brew" by the slot's date, or "maria rescheduled AI News: Daily at 2:00 PM
 * PT".
 */
export function toScheduleChangeNewsText({
	actorName,
	topicName,
	kind,
	scheduleChange,
}: {
	actorName: string
	topicName: string
	kind: ScanCalendarEntryKind
	scheduleChange: NewsEventScheduleChange
}): string {
	// a move of one names its new start, and a skip its day
	const noun = toScanCalendarEntryNoun(kind)
	const { movedTo, scheduledSlotDate, scheduleSentence } = scheduleChange
	if (scheduleChange.kind === "move" && movedTo) {
		return `${actorName} moved ${topicName}'s ${noun} to ${toDayAndTimeLabel(new Date(movedTo))}`
	}
	if (scheduleChange.kind === "skip" && scheduledSlotDate) {
		return `${actorName} skipped ${topicName}'s ${toScheduledSlotWeekdayLabel(scheduledSlotDate)} ${noun}`
	}

	// a move of them all names the schedule it set
	return scheduleSentence
		? `${actorName} rescheduled ${topicName}: ${scheduleSentence}`
		: `${actorName} rescheduled ${topicName}`
}

/**
 * Returns the toast after "Put it back": "Friday's brew is back."
 */
export function toPutBackToastText(kind: ScanCalendarEntryKind, startsAt: Date): string {
	return `${toWeekdayLabel(startsAt)}'s ${toScanCalendarEntryNoun(kind)} is back.`
}

// a slot's date as its weekday, the date the Topic's time zone gives it: "Friday"
function toScheduledSlotWeekdayLabel(scheduledSlotDate: string): string {
	return new Date(`${scheduledSlotDate}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" })
}

// an instant's weekday on the device: "Friday"
function toWeekdayLabel(date: Date): string {
	return date.toLocaleDateString("en-US", { weekday: "long" })
}

// an instant's weekday and clock time on the device: "Friday at 2:00 PM"
function toDayAndTimeLabel(date: Date): string {
	return `${toWeekdayLabel(date)} at ${toInstantTimeLabel(date)}`
}
