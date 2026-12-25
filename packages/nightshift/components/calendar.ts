// the Calendar contract: the views, the entry variants, the props both apps take, the time grid's measures, and the
// classes both apps draw. each app's implementation wraps its calendar library and adds what only its platform has
import { cva } from "class-variance-authority"
import type { ComponentPlatform } from "../componentPlatforms"

/**
 * The apps that keep an implementation of Calendar.
 * @public scripts/check-component-parity.ts reads it through a dynamic import of each contract file.
 */
export const platforms: ComponentPlatform[] = ["web", "mobile"]

/** The Calendar views: day, week and month. */
export const calendarViewNames = ["day", "week", "month"] as const

/** A Calendar view's name. */
export type CalendarView = (typeof calendarViewNames)[number]

/**
 * An entry's look: a past entry filled, an upcoming one outlined, a retry dashed, a running one locked, and a skipped
 * one struck through.
 */
const calendarEntryVariantNames = ["filled", "outlined", "dashed", "locked", "struckThrough"] as const

/** A Calendar entry's look. */
export type CalendarEntryVariant = (typeof calendarEntryVariantNames)[number]

/** One entry the Calendar places: its id, when it starts, its look, and whether it failed. Every entry drags. */
export type CalendarEvent = {
	id: string
	startsAt: Date
	variant: CalendarEntryVariant
	isFailed: boolean
	// whether it shows muted: its drawn time has ended, or it will not start
	isMuted: boolean
}

/**
 * The props both apps take. The date is the day the view shows or starts from, and the first day is 0 for Sunday. Every
 * drop calls `onEventDrop` and the entry goes back to where it was, so the caller moves it by passing new events or
 * says why it stays. A drag outlines the entry at the time or the day it would drop on with
 * `calendarDropOutlineClassName` over the highlight fill. The compact month draws no entries: it marks today and the
 * days in `markedDays`, and a press on a day calls `onDayPress`, as a press on a day's number does in the Month view.
 * `now` sets today, the time line and the Day and Week views' first scroll, for a story, and the clock does if it is
 * not given.
 */
export type CalendarSharedProps = {
	// what the view shows
	view: CalendarView
	date: Date
	firstDay: number
	events: CalendarEvent[]
	isCompact?: boolean
	markedDays?: { from: Date; to: Date }
	now?: Date

	// what a press, a page and a drop call
	onDateChange?: (date: Date) => void
	onDayPress?: (date: Date) => void
	onEventPress?: (eventId: string) => void
	onEventDrop?: (eventId: string, startsAt: Date) => void
}

/** The outline both apps draw over the entry at the time or the day a drag would drop it on. */
export const calendarDropOutlineClassName = "rounded-xs border-2 border-dashed border-primary"

/** The minutes a drop's start snaps to. */
export const CALENDAR_SNAP_MINUTES = 15

// the minutes an entry is drawn for in the Day and Week views, tall enough for its image and title
const CALENDAR_ENTRY_MINUTES = 30

/**
 * Returns the instant an entry's drawn time ends, CALENDAR_ENTRY_MINUTES after it starts.
 */
export function toCalendarEntryEnd(startsAt: Date): Date {
	return new Date(startsAt.getTime() + CALENDAR_ENTRY_MINUTES * 60_000)
}

/**
 * Returns the minutes into the day the Day and Week views first scroll to: two hours before now's hour, so the time
 * line shows in the upper part of the view with the last few entries above it.
 */
export function toCalendarScrollMinutes(now: Date): number {
	return Math.max(0, now.getHours() - 2) * 60
}

/** The pixels one hour takes in the Day and Week views, so an entry's 30 minutes fit its whole thumbnail. */
export const CALENDAR_HOUR_HEIGHT = 96

/**
 * The classes both apps draw on an entry's box: a row of the image and the title, a slight corner, and each look's
 * border and fill. A failed entry keeps its fill and takes the destructive border. An entry in a column too narrow for
 * its title holds its image alone, centered.
 */
export const calendarEntryBoxVariants = cva(
	"min-w-0 flex-row items-center gap-1.5 overflow-hidden rounded-xs border px-1 py-0.5",
	{
		variants: {
			// each look's border and fill
			variant: {
				filled: "border-transparent bg-secondary",
				outlined: "border-input bg-card",
				dashed: "border-dashed border-input bg-card",
				locked: "border-primary bg-card",
				struckThrough: "border-transparent bg-transparent",
			} satisfies Record<CalendarEntryVariant, string>,
			// a failed entry's border, over its look's
			isFailed: { true: "border-destructive", false: "" },
			// an entry whose time has ended, or that will not start, muted
			isMuted: { true: "opacity-60", false: "" },
			// an entry with its image and no title. a column stretches the image's box to the entry's width in both apps
			isImageOnly: { true: "w-full flex-col items-stretch justify-center p-0", false: "" },
		},
		// a skipped entry with no title to strike through, more muted than a past one. cn keeps this opacity over isMuted's
		compoundVariants: [{ variant: "struckThrough", isImageOnly: true, className: "opacity-40" }],
		defaultVariants: { variant: "outlined", isFailed: false, isMuted: false, isImageOnly: false },
	},
)

/**
 * The classes both apps add to the image of an entry with no title: its whole 3:2 picture at the entry's width, with the
 * thumbnail's corners scaled down to match, so it keeps the thumbnail's shape.
 */
export const calendarImageOnlyEntryImageClassName = "aspect-[3/2] h-auto w-full max-w-12 self-center rounded-[5px]"

/** The classes both apps draw on an entry's title: one line, and each look's text color. */
export const calendarEntryTitleVariants = cva("min-w-0 flex-1 text-xs font-medium", {
	variants: {
		variant: {
			filled: "text-secondary-foreground",
			outlined: "text-foreground",
			dashed: "text-muted-foreground",
			locked: "text-foreground",
			struckThrough: "text-muted-foreground line-through",
		} satisfies Record<CalendarEntryVariant, string>,
	},
	defaultVariants: { variant: "outlined" },
})

/**
 * The classes both apps draw on the compact month's day: a round cell with its number, the highlight on today, the
 * quiet fill on a day in view, and a muted number on a day of the months either side.
 */
export const calendarCompactDayVariants = cva("size-8 items-center justify-center rounded-full", {
	variants: {
		state: {
			plain: "",
			outside: "",
			today: "bg-primary",
			marked: "bg-secondary",
		} satisfies Record<CalendarCompactDayState, string>,
	},
	defaultVariants: { state: "plain" },
})

/** The classes both apps draw on the compact month's day number, by the same states as its cell. */
export const calendarCompactDayTextVariants = cva("text-xs tabular-nums", {
	variants: {
		state: {
			plain: "text-foreground",
			outside: "text-muted-foreground",
			today: "font-bold text-primary-foreground",
			marked: "text-secondary-foreground",
		} satisfies Record<CalendarCompactDayState, string>,
	},
	defaultVariants: { state: "plain" },
})

/** A compact month day's state, which picks its classes. */
export type CalendarCompactDayState = "plain" | "outside" | "today" | "marked"

/**
 * Returns a compact month day's state: today first, then a day in the marked range, then a day of the months either
 * side.
 */
export function toCalendarCompactDayState({
	day,
	isToday,
	isCurrentMonth,
	markedDays,
}: {
	day: Date
	isToday: boolean
	isCurrentMonth: boolean
	markedDays: CalendarSharedProps["markedDays"]
}): CalendarCompactDayState {
	// today, then a marked day, then the month's own days
	if (isToday) {
		return "today"
	}
	if (markedDays && day >= toStartOfDay(markedDays.from) && day <= toStartOfDay(markedDays.to)) {
		return "marked"
	}
	return isCurrentMonth ? "plain" : "outside"
}

// a date's local midnight
function toStartOfDay(day: Date): Date {
	return new Date(day.getFullYear(), day.getMonth(), day.getDate())
}
