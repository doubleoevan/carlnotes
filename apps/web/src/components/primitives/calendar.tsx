// the web implementation of the Nightshift Calendar: FullCalendar Standard's time grid for the Day and Week views and
// its day grid for the Month view and the compact month, with the classic theme's colors read from Nightshift tokens.
// the entries are controlled: a drop always returns to its place, and the caller moves the entry by passing new events.
// a drag outlines the entry at the time or the day it would drop on, FullCalendar's mirror of it

import { cn } from "@carlnotes/nightshift/classNames"
import {
	CALENDAR_HOUR_HEIGHT,
	CALENDAR_SNAP_MINUTES,
	type CalendarEvent,
	type CalendarSharedProps,
	type CalendarView,
	calendarCompactDayTextVariants,
	calendarCompactDayVariants,
	toCalendarCompactDayState,
	toCalendarEntryEnd,
	toCalendarScrollMinutes,
} from "@carlnotes/nightshift/components/calendar"
import FullCalendar, { type CalendarRef, type DayCellInfo, type EventDisplayInfo } from "@fullcalendar/react"
import dayGridPlugin from "@fullcalendar/react/daygrid"
import interactionPlugin from "@fullcalendar/react/interaction"
import classicThemePlugin from "@fullcalendar/react/themes/classic"
import timeGridPlugin from "@fullcalendar/react/timegrid"
import { type ReactNode, useEffect, useMemo, useRef } from "react"
import "@fullcalendar/react/skeleton.css"
import "@fullcalendar/react/themes/classic/theme.css"
import "./calendar.css"

/** The web Calendar: the shared props, the entry each event draws, and the classes on its outer box. */
export type CalendarProps = CalendarSharedProps & {
	renderEvent?: (event: CalendarEvent) => ReactNode
	className?: string
}

// FullCalendar's view for each of ours, and the plugins and measures every view shares
const VIEW_TYPES: Record<CalendarView, string> = { day: "timeGridDay", week: "timeGridWeek", month: "dayGridMonth" }
const PLUGINS = [dayGridPlugin, timeGridPlugin, interactionPlugin, classicThemePlugin]
const SNAP_DURATION = { minutes: CALENDAR_SNAP_MINUTES }
const TIME_GRID_SLOT_HEIGHT = CALENDAR_HOUR_HEIGHT / 2

// the Week and Day views' drop outline: the shared dashed outline, over the highlight the Month view fills the drop
// day with, and the entry drawn inside it left clear so the fill shows through. Each class is important, because the
// theme's own event styles win over a plain class
const CALENDAR_DROP_OUTLINE_CLASS =
	"rounded-xs! border-2! border-dashed! border-primary! bg-(--fc-classic-highlight)! [&_*]:bg-transparent!"

/**
 * Shows the calendar in one view, or the compact month a page keeps beside it.
 */
export function Calendar({
	view,
	date,
	firstDay,
	events,
	isCompact = false,
	markedDays,
	now,
	onDayPress,
	onEventPress,
	onEventDrop,
	renderEvent,
	className,
}: CalendarProps) {
	const calendarRef = useRef<CalendarRef>(null)
	const viewType = isCompact ? VIEW_TYPES.month : VIEW_TYPES[view]

	// move FullCalendar to the view and the date the caller holds
	useEffect(() => {
		calendarRef.current?.getApi().changeView(viewType, date)
	}, [viewType, date])

	// FullCalendar's events, each drawn for the entry's minutes
	const fullCalendarEvents = useMemo(
		() =>
			isCompact
				? []
				: events.map((event) => ({
						id: event.id,
						start: event.startsAt,
						end: toCalendarEntryEnd(event.startsAt),
						durationEditable: false,
						extendedProps: { calendarEvent: event },
					})),
		[events, isCompact],
	)

	// the compact month's day: a round cell with its number, marked for today or a day in view, and muted outside the
	// month
	const renderCompactDay = (dayCell: DayCellInfo) => {
		const state = toCalendarCompactDayState({
			day: dayCell.date,
			isToday: dayCell.isToday,
			isCurrentMonth: !dayCell.isOther,
			markedDays,
		})
		return (
			<span className={cn("flex", calendarCompactDayVariants({ state }))}>
				<span className={calendarCompactDayTextVariants({ state })}>{dayCell.dayNumberText}</span>
			</span>
		)
	}

	// an entry's content: the caller's drawing of the event, or its id
	const renderEventContent = ({ event }: EventDisplayInfo) => {
		const calendarEvent = event.extendedProps.calendarEvent as CalendarEvent
		return renderEvent ? renderEvent(calendarEvent) : calendarEvent.id
	}

	return (
		<div className={cn("nightshift-calendar h-full min-h-0", isCompact && "nightshift-calendar-compact", className)}>
			<FullCalendar
				ref={calendarRef}
				plugins={PLUGINS}
				initialView={viewType}
				initialDate={date}
				firstDay={firstDay}
				now={now}
				headerToolbar={false}
				height={isCompact ? "auto" : "100%"}
				// the weekday letters scroll away with the compact month's days
				tableHeaderSticky={false}
				events={fullCalendarEvents}
				eventColor="transparent"
				eventContrastColor="var(--color-foreground)"
				eventContent={renderEventContent}
				// a month entry starts at its day's left edge, with no room kept for the theme's dot
				listItemEventBeforeClass="hidden!"
				eventClick={({ event }) => onEventPress?.(event.id)}
				editable={!isCompact}
				eventDurationEditable={false}
				snapDuration={SNAP_DURATION}
				longPressDelay={500}
				eventDrop={({ event, revert }) => {
					revert()
					if (event.start) {
						onEventDrop?.(event.id, event.start)
					}
				}}
				slotMinHeight={TIME_GRID_SLOT_HEIGHT}
				scrollTime={{ minutes: toCalendarScrollMinutes(now ?? new Date()) }}
				allDaySlot={false}
				nowIndicator
				nowIndicatorLineClass="nightshift-calendar-time-line"
				dayMaxEvents
				fixedWeekCount={false}
				navLinks={!isCompact}
				navLinkDayClick={(day: Date) => onDayPress?.(day)}
				dateClick={isCompact ? ({ date: day }) => onDayPress?.(day) : undefined}
				dayHeaderFormat={isCompact ? { weekday: "narrow" } : undefined}
				dayCellTopContent={isCompact ? renderCompactDay : undefined}
				// the compact month's day sits under the middle of its weekday's letter
				dayCellTopClass={isCompact ? "justify-center!" : undefined}
				// an entry shows the move cursor over the theme's pointer, the drop day or time its outline over the
				// month's highlight fill, and the dragged entry fades in its old place
				eventClass={({ isDraggable, isMirror, isDragging }) =>
					cn(
						isDraggable ? "cursor-move!" : "cursor-pointer",
						isMirror && CALENDAR_DROP_OUTLINE_CLASS,
						isDragging && !isMirror && "opacity-50",
					)
				}
				dayCellClass={isCompact ? "cursor-pointer" : undefined}
			/>
		</div>
	)
}
