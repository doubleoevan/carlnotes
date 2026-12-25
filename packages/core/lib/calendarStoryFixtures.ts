// the Calendar stories' fixtures, shared by the web and the mobile stories: a December 2026 week at 10:30 AM on
// Thursday the 10th, with an entry in each look, and a few entries in the weeks around it for the Month view
import { type CalendarEvent, toCalendarEntryEnd } from "@carlnotes/nightshift/components/calendar"

// a local date and time in December 2026, so each entry sits at its hour in any time zone
const toDecemberDate = (day: number, hours: number, minutes = 0): Date => new Date(2026, 11, day, hours, minutes)

/** The instant the Calendar stories take as now. */
export const CALENDAR_STORY_NOW = toDecemberDate(10, 10, 30)

// the entries by look, before each is muted or not by its end
const CALENDAR_STORY_ENTRIES: Omit<CalendarEvent, "isMuted">[] = [
	// past entries, one of them failed
	{ id: "ai-news-tuesday", startsAt: toDecemberDate(8, 9), variant: "filled", isFailed: false },
	{ id: "rust-weekly", startsAt: toDecemberDate(9, 14), variant: "filled", isFailed: true },
	{ id: "ai-news-thursday", startsAt: toDecemberDate(10, 9), variant: "filled", isFailed: false },

	// a running Inspection and its Topic's retry
	{ id: "health-code", startsAt: toDecemberDate(10, 10, 15), variant: "locked", isFailed: false },
	{ id: "health-code-retry", startsAt: toDecemberDate(11, 14), variant: "dashed", isFailed: false },

	// upcoming Scans, and a skipped one
	{ id: "coffee", startsAt: toDecemberDate(10, 15), variant: "outlined", isFailed: false },
	{ id: "ai-news-friday", startsAt: toDecemberDate(11, 9), variant: "outlined", isFailed: false },
	{ id: "tea", startsAt: toDecemberDate(12, 8), variant: "struckThrough", isFailed: false },

	// the weeks around it, for the Month view
	{ id: "rust-weekly-past", startsAt: toDecemberDate(2, 14), variant: "filled", isFailed: false },
	{ id: "rust-weekly-next", startsAt: toDecemberDate(16, 14), variant: "outlined", isFailed: false },
	{ id: "tea-next", startsAt: toDecemberDate(19, 8), variant: "outlined", isFailed: false },
	{ id: "rust-weekly-last", startsAt: toDecemberDate(30, 14), variant: "outlined", isFailed: false },
]

/** The entries the Calendar stories draw, by look, muted once they end, with their titles in `CALENDAR_STORY_TITLES`. */
export const CALENDAR_STORY_EVENTS: CalendarEvent[] = CALENDAR_STORY_ENTRIES.map((entry) => ({
	...entry,
	isMuted: toCalendarEntryEnd(entry.startsAt) <= CALENDAR_STORY_NOW,
}))

/** Each story entry's title, by its id. */
export const CALENDAR_STORY_TITLES: Record<string, string> = {
	"ai-news-tuesday": "AI News",
	"rust-weekly": "Rust Weekly",
	"ai-news-thursday": "AI News",
	"health-code": "carlnotes/carlnotes",
	"health-code-retry": "carlnotes/carlnotes",
	coffee: "Coffee Roasting",
	"ai-news-friday": "AI News",
	tea: "Tea Gardens",
	"rust-weekly-past": "Rust Weekly",
	"rust-weekly-next": "Rust Weekly",
	"tea-next": "Tea Gardens",
	"rust-weekly-last": "Rust Weekly",
}
