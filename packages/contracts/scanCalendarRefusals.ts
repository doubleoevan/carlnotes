// the Scan Calendar's refusal lines in Carl's voice, which the apps' toasts and the calendar's MCP tools both say: why
// a move or a skip was refused, who may change a schedule, and any other failure. The copy calls a Scan a "brew"
import type { ScanCalendarEntryKind, ScheduleChangeRefusalReason } from "./scanCalendar"

// any failure, and a user who may not change the schedule
export const SCAN_CALENDAR_FAILED_SAVE_TEXT = "Carl couldn't save that. Try again in a moment."
export const SCAN_CALENDAR_FORBIDDEN_TEXT = "Only the topic's owner and its team can change its schedule."

/**
 * Returns the customer noun for an entry's kind: "brew" for a Scan and "inspection" for an Inspection.
 */
export function toScanCalendarEntryNoun(kind: ScanCalendarEntryKind): "brew" | "inspection" {
	return kind === "scan" ? "brew" : "inspection"
}

/**
 * Returns why a move or a skip was refused, in plain words.
 */
export function toScheduleRefusalText(reason: ScheduleChangeRefusalReason, kind: ScanCalendarEntryKind): string {
	// the move rules, by the period a frequency keeps a slot in
	const noun = toScanCalendarEntryNoun(kind)
	const refusalTexts: Record<ScheduleChangeRefusalReason, string> = {
		otherDay: `A daily ${noun} can't be moved to a different day.`,
		takenDay: `That day already has a ${noun} for this topic.`,
		otherWeek: `A weekly ${noun} can't be moved to a different week.`,
		otherTwoWeeks: `A ${noun} every 2 weeks can't be moved to a different two weeks.`,
		otherMonth: `A monthly ${noun} can't be moved to a different month.`,
		// a time or a slot that cannot move, and a time a picker never offers
		past: "That time has passed. Pick a later one.",
		running: kind === "scan" ? "This one is brewing right now." : "This one is running right now.",
		offQuarterHour: SCAN_CALENDAR_FAILED_SAVE_TEXT,
		noScheduledSlot: SCAN_CALENDAR_FAILED_SAVE_TEXT,
	}
	return refusalTexts[reason]
}
