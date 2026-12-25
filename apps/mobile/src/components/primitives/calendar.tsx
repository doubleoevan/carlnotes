// the mobile implementation of the Nightshift Calendar: super-calendar's day, week and month modes, with its theme read
// from the Nightshift palette in the color mode the app draws in. the entries are controlled: every drop returns, and
// the caller moves an entry by passing new events. a drag outlines the entry at the time it would drop on
import { cn } from "@carlnotes/nightshift/classNames"
import { darkRoast, latte, type Palette } from "@carlnotes/nightshift/colors"
import {
	CALENDAR_HOUR_HEIGHT,
	CALENDAR_SNAP_MINUTES,
	type CalendarEvent,
	type CalendarSharedProps,
	calendarCompactDayTextVariants,
	calendarCompactDayVariants,
	calendarDropOutlineClassName,
	toCalendarCompactDayState,
	toCalendarEntryEnd,
	toCalendarScrollMinutes,
} from "@carlnotes/nightshift/components/calendar"
import { fontFamilies } from "@carlnotes/nightshift/typography"
import {
	type MonthDateInfo,
	type PartialCalendarTheme,
	type RenderEventArgs,
	Calendar as SuperCalendar,
	type WeekStartsOn,
} from "@super-calendar/native"
import { createContext, type ReactNode, useContext, useMemo } from "react"
import { Pressable, View } from "react-native"
import { useColorMode } from "@/theme"
import { Text } from "./text"

/** The mobile Calendar: the shared props, the entry each event draws, and the classes on its outer view. */
export type CalendarProps = CalendarSharedProps & {
	renderEvent?: (event: CalendarEvent) => ReactNode
	className?: string
}

// the data each super-calendar event holds: its id and the shared event it draws
type SuperCalendarEventData = { id: string; calendarEvent: CalendarEvent }

// the compact month's height for six weeks of round day cells under the weekday row, and its container's width, as the
// web's month takes. nothing around it gives it a height
const COMPACT_MONTH_CLASS = "h-64 w-full"

// the points an entry takes in a month cell: its 32-point image with the entry's padding and border, as the web's
// month draws it. super-calendar's default fits one line of text. a full cell ends in the web's "+2 more" row
const MONTH_ENTRY_HEIGHT = 38

// the caller's drawing of an event, which the stable event box below reads
const RenderEventContext = createContext<CalendarProps["renderEvent"]>(undefined)

/**
 * Shows the calendar in one view, or the compact month a screen opens from its header.
 */
export function Calendar({
	view,
	date,
	firstDay,
	events,
	isCompact = false,
	markedDays,
	now,
	onDateChange,
	onDayPress,
	onEventPress,
	onEventDrop,
	renderEvent,
	className,
}: CalendarProps) {
	const colorMode = useColorMode()
	const theme = useMemo(() => toCalendarTheme(colorMode === "dark" ? darkRoast : latte), [colorMode])

	// super-calendar's events, each drawn for the entry's minutes
	const superCalendarEvents = useMemo(
		() =>
			isCompact
				? []
				: events.map((event) => ({
						id: event.id,
						title: "",
						start: event.startsAt,
						end: toCalendarEntryEnd(event.startsAt),
						calendarEvent: event,
					})),
		[events, isCompact],
	)

	// the compact month's day: a round cell with its number, marked for today or a day in view, and muted outside the
	// month
	const renderCompactDay = (day: Date, dayInfo: MonthDateInfo) => {
		const state = toCalendarCompactDayState({
			day,
			isToday: dayInfo.isToday,
			isCurrentMonth: dayInfo.isCurrentMonth,
			markedDays,
		})
		return (
			<View className={cn("self-center", calendarCompactDayVariants({ state }))}>
				<Text className={calendarCompactDayTextVariants({ state })}>{day.getDate()}</Text>
			</View>
		)
	}

	return (
		<View className={cn(isCompact ? COMPACT_MONTH_CLASS : "min-h-0 flex-1", className)}>
			<RenderEventContext.Provider value={renderEvent}>
				<SuperCalendar<SuperCalendarEventData>
					mode={isCompact ? "month" : view}
					date={date}
					onChangeDate={(nextDate) => onDateChange?.(nextDate)}
					now={now}
					weekStartsOn={firstDay as WeekStartsOn}
					events={superCalendarEvents}
					getEventId={(event) => event.id}
					renderEvent={CalendarEventBox}
					onPressEvent={(event) => onEventPress?.(event.id)}
					onPressDay={(day) => onDayPress?.(day)}
					onPressDateHeader={(day) => onDayPress?.(day)}
					onDragEvent={(event, startsAt) => {
						// every drop goes back, as the web's does. the caller moves an entry by passing new events
						onEventDrop?.(event.id, startsAt)
						return false
					}}
					dragStepMinutes={CALENDAR_SNAP_MINUTES}
					eventDurationEditable={false}
					showDragHandle={false}
					hourHeight={CALENDAR_HOUR_HEIGHT}
					chipHeight={MONTH_ENTRY_HEIGHT}
					moreLabel="+{moreCount} more"
					scrollOffsetMinutes={toCalendarScrollMinutes(now ?? new Date())}
					ampm
					showAllDayEventCell={false}
					highlightWeekends={false}
					showTitle={false}
					weekdayFormat={isCompact ? "narrow" : "short"}
					renderCustomDateForMonth={isCompact ? renderCompactDay : undefined}
					theme={theme}
				/>
			</RenderEventContext.Provider>
		</View>
	)
}

// one event's box: the caller's drawing in a pressable that keeps super-calendar's press, long press and screen reader
// actions, so a tap loads the schedule card and VoiceOver and TalkBack can move it without a drag. A drag draws the
// event at the time it would drop on, which the outline and the web Month view's highlight fill mark
function CalendarEventBox({
	event,
	onPress,
	onLongPress,
	accessibilityActions,
	onAccessibilityAction,
}: RenderEventArgs<SuperCalendarEventData>) {
	const renderEvent = useContext(RenderEventContext)
	const isDropPreview = event.start.getTime() !== event.calendarEvent.startsAt.getTime()
	return (
		<Pressable
			className={cn("flex-1", isDropPreview && calendarDropOutlineClassName)}
			accessibilityRole="button"
			accessibilityActions={accessibilityActions}
			onAccessibilityAction={onAccessibilityAction}
			onPress={onPress}
			onLongPress={onLongPress}
		>
			{renderEvent ? renderEvent(event.calendarEvent) : <Text>{event.id}</Text>}
			{/* the highlight over the drawn entry, which fills its own box */}
			{isDropPreview && <View pointerEvents="none" className="bg-primary/20 absolute inset-0 rounded-xs" />}
		</Pressable>
	)
}

// super-calendar's theme from a Nightshift palette: its text, grid, today, time line and selection colors, the app's
// sans font on every label, an event chip with no fill of its own, and the time line behind the entries, so it never
// strikes through a title. the entry draws its look
function toCalendarTheme(palette: Palette): PartialCalendarTheme {
	const fontFamily = fontFamilies.sans.name
	return {
		colors: {
			text: palette.foreground,
			textMuted: palette.mutedForeground,
			textDisabled: palette.mutedForeground,
			gridLine: palette.separator,
			surface: palette.card,
			hoverBackground: palette.accent,
			todayBackground: palette.primary,
			todayText: palette.primaryForeground,
			selectedBackground: palette.secondary,
			selectedText: palette.secondaryForeground,
			rangeBackground: palette.secondary,
			nowIndicator: palette.destructive,
			eventBackground: "transparent",
			eventText: palette.foreground,
		},
		text: {
			dayNumber: { fontFamily, fontSize: 15 },
			columnHeaderWeekday: { fontFamily, fontSize: 11 },
			weekday: { fontFamily, fontSize: 12 },
			monthTitle: { fontFamily, fontSize: 17 },
			dateCell: { fontFamily, fontSize: 13 },
			hourLabel: { fontFamily, fontSize: 11 },
			more: { fontFamily, fontSize: 11 },
			eventTitle: { fontFamily, fontSize: 12, lineHeight: 16 },
		},
		containers: {
			monthEvent: { backgroundColor: "transparent" },
			timeGridEvent: { backgroundColor: "transparent" },
			nowIndicator: { zIndex: -1 },
		},
	}
}
