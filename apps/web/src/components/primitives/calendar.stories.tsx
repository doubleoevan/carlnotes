// the calendar primitive: the Day, Week and Month views with an entry in each look, the compact month a page keeps
// beside them, and a drag that refuses a drop into the past, light and dark, on a phone and at desktop width
import {
	CALENDAR_STORY_EVENTS,
	CALENDAR_STORY_NOW,
	CALENDAR_STORY_TITLES,
} from "@carlnotes/core/lib/calendarStoryFixtures"
import { cn } from "@carlnotes/nightshift/classNames"
import {
	type CalendarEvent,
	calendarEntryBoxVariants,
	calendarEntryTitleVariants,
	calendarViewNames,
} from "@carlnotes/nightshift/components/calendar"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { useState } from "react"
import { expect } from "storybook/test"
import { DESKTOP_VIEWPORT_GLOBALS, PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { Calendar, type CalendarProps } from "./calendar"

// a story entry: the contract's box with the entry's title, as the page draws it beside the Topic's image
const renderStoryEvent = (event: CalendarEvent) => (
	<span
		className={cn(
			"flex h-full",
			calendarEntryBoxVariants({ variant: event.variant, isFailed: event.isFailed, isMuted: event.isMuted }),
		)}
	>
		<span className={cn("truncate", calendarEntryTitleVariants({ variant: event.variant }))}>
			{CALENDAR_STORY_TITLES[event.id]}
		</span>
	</span>
)

// the calendar holding its own entries, so a drop that is allowed moves the entry and one that is not returns
function StoryCalendar(props: CalendarProps) {
	const [events, setEvents] = useState(props.events)
	const [date, setDate] = useState(props.date)

	// move a dropped entry to its new start, unless the drop is in the past
	const handleEventDrop = (eventId: string, startsAt: Date) => {
		if (startsAt >= CALENDAR_STORY_NOW) {
			setEvents((current) => current.map((event) => (event.id === eventId ? { ...event, startsAt } : event)))
		}
	}

	return (
		<div className={props.isCompact ? "w-64" : "h-[40rem]"}>
			<Calendar {...props} events={events} date={date} onDayPress={setDate} onEventDrop={handleEventDrop} />
		</div>
	)
}

const meta = {
	title: "Primitives/Calendar",
	component: Calendar,
	args: {
		view: "week",
		date: CALENDAR_STORY_NOW,
		now: CALENDAR_STORY_NOW,
		firstDay: 0,
		events: CALENDAR_STORY_EVENTS,
		renderEvent: renderStoryEvent,
	},
	argTypes: {
		view: { control: "inline-radio", options: calendarViewNames },
		renderEvent: { control: false },
	},
	render: (args) => <StoryCalendar {...args} />,
	globals: DESKTOP_VIEWPORT_GLOBALS,
} satisfies Meta<typeof Calendar>

export default meta
type Story = StoryObj<typeof meta>

// the week at desktop width: a filled past entry, a failed one, a running one locked, an outlined upcoming one that
// drags, a dashed retry and a skipped one struck through
export const Week: Story = {}

// the week in dark mode
export const WeekDark: Story = { globals: { ...DESKTOP_VIEWPORT_GLOBALS, theme: "dark" } }

// one day on a phone, the view a phone opens in, with the current time line behind the running entry
export const Day: Story = {
	args: { view: "day" },
	globals: PHONE_VIEWPORT_GLOBALS,
	play: async ({ canvasElement }) => {
		const timeLine = canvasElement.querySelector(".nightshift-calendar-time-line")
		await expect(timeLine?.parentElement).toHaveStyle({ zIndex: "0" })
	},
}

// one day on a phone in dark mode
export const DayDark: Story = { args: { view: "day" }, globals: { ...PHONE_VIEWPORT_GLOBALS, theme: "dark" } }

// the month at desktop width, each day's entries in time order
export const Month: Story = {
	args: { view: "month" },
	play: async ({ canvas }) => {
		// an entry starts within a few pixels of its day's left edge
		const [calendarEntry] = await canvas.findAllByRole("listitem")
		const calendarEntryBox = calendarEntry?.querySelector("span") as HTMLElement
		const calendarDayCell = calendarEntry?.closest("[role=cell]") as HTMLElement
		const calendarEntryIndent =
			calendarEntryBox.getBoundingClientRect().left - calendarDayCell.getBoundingClientRect().left
		await expect(calendarEntryIndent).toBeLessThan(8)
	},
}

// the month on a phone
export const MonthPhone: Story = { args: { view: "month" }, globals: PHONE_VIEWPORT_GLOBALS }

// the month in dark mode
export const MonthDark: Story = { args: { view: "month" }, globals: { ...DESKTOP_VIEWPORT_GLOBALS, theme: "dark" } }

// the compact month beside the view, marking today and the week in view, with no entries
export const CompactMonth: Story = {
	args: { isCompact: true, markedDays: { from: new Date(2026, 11, 6), to: new Date(2026, 11, 12) } },
	play: async ({ canvas, canvasElement }) => {
		// the weekday letters scroll with the days, so nothing around them is sticky
		let calendarElement = (await canvas.findAllByRole("columnheader"))[0] as HTMLElement
		while (calendarElement !== canvasElement) {
			await expect(calendarElement).not.toHaveStyle({ position: "sticky" })
			calendarElement = calendarElement.parentElement as HTMLElement
		}
	},
}

// the compact month in dark mode
export const CompactMonthDark: Story = {
	args: { isCompact: true, markedDays: { from: new Date(2026, 11, 6), to: new Date(2026, 11, 12) } },
	globals: { ...DESKTOP_VIEWPORT_GLOBALS, theme: "dark" },
}
