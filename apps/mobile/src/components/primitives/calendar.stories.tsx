// the mobile Calendar: the Day, Week and Month views with an entry in each look, the compact month a screen opens from
// its header, and a long press drag that refuses a drop into the past, light and dark, with the web stories' names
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
import type { Meta, StoryObj } from "@storybook/react-native"
import { useState } from "react"
import { View } from "react-native"
import { Calendar, type CalendarProps } from "./calendar"
import { Text } from "./text"

// a story entry: the contract's box with the entry's title, as the screen draws it beside the Topic's image
const renderStoryEvent = (event: CalendarEvent) => (
	<View
		className={cn(
			"flex-1",
			calendarEntryBoxVariants({ variant: event.variant, isFailed: event.isFailed, isMuted: event.isMuted }),
		)}
	>
		<Text className={calendarEntryTitleVariants({ variant: event.variant })} numberOfLines={1}>
			{CALENDAR_STORY_TITLES[event.id]}
		</Text>
	</View>
)

// the calendar holding its own entries and date, so a drop that is allowed moves the entry and one that is not returns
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
		<View className={props.isCompact ? "p-4" : "flex-1"}>
			<Calendar
				{...props}
				events={events}
				date={date}
				onDateChange={setDate}
				onDayPress={setDate}
				onEventDrop={handleEventDrop}
			/>
		</View>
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
	parameters: { layout: "fullscreen" },
	render: (args) => <StoryCalendar {...args} />,
} satisfies Meta<typeof Calendar>

export default meta
type Story = StoryObj<typeof meta>

// the week: a filled past entry, a failed one, a running one locked, an outlined upcoming one that drags, a dashed
// retry and a skipped one struck through
export const Week: Story = {}

// the week in dark mode
export const WeekDark: Story = { globals: { backgrounds: { value: "dark" } } }

// one day, the view a phone opens in
export const Day: Story = { args: { view: "day" } }

// one day in dark mode
export const DayDark: Story = { args: { view: "day" }, globals: { backgrounds: { value: "dark" } } }

// the month, each day's entries in time order
export const Month: Story = { args: { view: "month" } }

// the month in dark mode
export const MonthDark: Story = { args: { view: "month" }, globals: { backgrounds: { value: "dark" } } }

// the compact month the header's title opens, marking today and the week in view, with no entries
export const CompactMonth: Story = {
	args: { isCompact: true, markedDays: { from: new Date(2026, 11, 6), to: new Date(2026, 11, 12) } },
}

// the compact month in dark mode
export const CompactMonthDark: Story = {
	args: { isCompact: true, markedDays: { from: new Date(2026, 11, 6), to: new Date(2026, 11, 12) } },
	globals: { backgrounds: { value: "dark" } },
}
