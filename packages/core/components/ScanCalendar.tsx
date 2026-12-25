// the Scan Calendar's page body, which customer copy calls Carl's Calendar: the header with the count, the estimate and
// the card of Today, the arrows and the month, the row of the Filters menu, the date with the time zone and the view
// select, and the Day, Week or Month view with its entries, whose press loads the schedule card and whose drop moves
// them
import type { ScanCalendarResponse, ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import type { CalendarEvent, CalendarSharedProps, CalendarView } from "@carlnotes/nightshift/components/calendar"
import { type ComponentType, type ReactNode, useState } from "react"
import { useScanCalendar } from "../hooks/useScanCalendar"
import { useScanCalendarActions } from "../hooks/useScanCalendarActions"
import type { ConfirmElementProps } from "../lib/confirmElement"
import {
	SCAN_CALENDAR_NO_FILTERS,
	type ScanCalendarFilters,
	toCalendarEvent,
	toFilteredEntries,
	toScanCalendarRange,
} from "../lib/scanCalendarView"
import type { ScanCalendarToasts } from "../lib/scanCalendarWrites"
import type { InspectionFilterElements } from "./InspectionFilter"
import { ScanCalendarDialogs } from "./ScanCalendarDialogs"
import { ScanCalendarEntry, type ScanCalendarEntryElements } from "./ScanCalendarEntry"
import type { ScanCalendarEstimateElements } from "./ScanCalendarEstimate"
import { ScanCalendarFilterMenu } from "./ScanCalendarFilterMenu"
import { ScanCalendarHeader } from "./ScanCalendarHeader"
import { ScanCalendarMonthCard } from "./ScanCalendarMonthCard"
import { ScanCalendarScheduleCard, type ScanCalendarScheduleElements } from "./ScanCalendarScheduleCard"
import { ScanCalendarStatus } from "./ScanCalendarStatus"
import { ScanCalendarViewRow } from "./ScanCalendarViewRow"

// each app's elements: a group, a line of text, the page title, a button, the view select, the Filters menu's
// checklist, the calendar, an entry's parts, a past Scan's note, the drop's dialog, the schedule card's parts, and the
// estimate
export type ScanCalendarElements = {
	Group: ComponentType<{ className?: string; children: ReactNode }>
	Text: ComponentType<{ className?: string; children: ReactNode }>
	Title: ComponentType<{ children: string }>
	Button: ComponentType<{
		children?: string
		label: string
		variant: "default" | "outline" | "ghost" | "plain"
		icon?: "previous" | "next" | "retry"
		onPress: () => void
	}>
	Select: ComponentType<{
		label: string
		value: string
		options: { value: string; label: string }[]
		onChange: (value: string) => void
	}>
	FilterMenu: InspectionFilterElements
	Calendar: ComponentType<CalendarSharedProps & { renderEvent?: (event: CalendarEvent) => ReactNode }>
	Entry: ScanCalendarEntryElements
	ScanNote: ComponentType<{ scanId: string; topic: ScanCalendarTopic; onClose: () => void }>
	Confirm: ComponentType<ConfirmElementProps>
	Schedule: ScanCalendarScheduleElements
	Estimate: ScanCalendarEstimateElements
}

// a fixed read in place of the poll, for a story
type StoryScanCalendarState = { scanCalendar: ScanCalendarResponse | null; isLoading: boolean; isFailed: boolean }

// whether the page shows at phone width, the clock and the first view for a story, the feed's button, the app's
// toasts, and its elements
export type ScanCalendarProps = {
	isPhone: boolean
	now?: Date
	initialView?: CalendarView
	initialDate?: Date
	fixedState?: StoryScanCalendarState
	feedButton?: ReactNode
	canPurchase?: boolean
	toasts: ScanCalendarToasts
	elements: ScanCalendarElements
}

// the week starts on Sunday, as the schedule's weeks do
const FIRST_DAY = 0

/**
 * Shows the Scan Calendar's page body, the same on the web and in the app.
 */
export function ScanCalendar({
	isPhone,
	now,
	initialView,
	initialDate,
	fixedState,
	feedButton,
	canPurchase = false,
	toasts,
	elements,
}: ScanCalendarProps) {
	const { Group, Calendar } = elements

	// the view the user picked, or the width's own (Day on a phone and Week wider), the date it shows, the filters, and
	// the followed Topics switch. A change of width keeps them all and the schedule card's Topic
	const [pickedView, setView] = useState<CalendarView | null>(initialView ?? null)
	const view = pickedView ?? (isPhone ? "day" : "week")
	const [date, setDate] = useState(() => initialDate ?? now ?? new Date())
	const [filters, setFilters] = useState<ScanCalendarFilters>(SCAN_CALENDAR_NO_FILTERS)
	const [isFollowedShown, setIsFollowedShown] = useState(true)

	// the read of the weeks that hold the date's month, or the story's fixed read, and the actions on its entries
	const range = toScanCalendarRange(date)
	const polledState = useScanCalendar({ ...range, isFollowedShown, isEnabled: !fixedState })
	const { scanCalendar, isLoading, isFailed } = fixedState ?? polledState
	const actions = useScanCalendarActions({
		scanCalendar,
		reload: polledState.reload,
		toasts,
		canPurchase,
		now,
	})

	// a day pressed in the month above the view, or a day's number in the Month view, which opens its Day view
	const showDay = (day: Date, isDayNumber: boolean): void => {
		setDate(day)
		if (isDayNumber) {
			setView("day")
		}
	}

	// a phone's seven day columns fit an entry's image and not its title
	const isEntryImageOnly = isPhone && view !== "day"

	// the entries the filters leave, as the calendar draws them, each with its Topic's image and title, and a drop the
	// dialog asks about at its drop
	const { pendingMove } = actions
	const events = toFilteredEntries(scanCalendar, filters).map((entry) =>
		toCalendarEvent(entry, pendingMove?.entry.id === entry.id ? pendingMove.movedTo : null, now ?? new Date()),
	)
	const renderEvent = (event: CalendarEvent): ReactNode => {
		const entryAndTopic = actions.toEntryAndTopic(event.id)
		return (
			entryAndTopic && (
				<ScanCalendarEntry
					{...entryAndTopic}
					variant={event.variant}
					isFailed={event.isFailed}
					isMuted={event.isMuted}
					isImageOnly={isEntryImageOnly}
					elements={elements.Entry}
				/>
			)
		)
	}

	// the month, the Filters menu, and the view. A press anywhere on an entry loads the schedule card, and a refused
	// drop says why
	const month = (
		<Calendar
			view="month"
			isCompact
			date={date}
			firstDay={FIRST_DAY}
			events={[]}
			markedDays={toCompactMonthMarkedDays(view, date)}
			now={now}
			onDateChange={setDate}
			onDayPress={(day) => showDay(day, false)}
		/>
	)
	const filterMenu = (
		<ScanCalendarFilterMenu
			scanCalendar={scanCalendar}
			filters={filters}
			onFiltersChange={setFilters}
			isFollowedShown={isFollowedShown}
			onFollowedShownChange={setIsFollowedShown}
			elements={elements}
		/>
	)
	const calendar = (
		<Calendar
			view={view}
			date={date}
			firstDay={FIRST_DAY}
			events={events}
			now={now}
			onDateChange={setDate}
			onDayPress={(day) => showDay(day, true)}
			onEventPress={actions.pressEntry}
			onEventDrop={actions.dropEntry}
			renderEvent={renderEvent}
		/>
	)
	return (
		<Group className="flex min-h-0 flex-1 flex-col gap-3">
			<ScanCalendarHeader feedButton={feedButton} elements={elements} />
			<ScanCalendarStatus
				scanCalendar={scanCalendar}
				isLoading={isLoading}
				isFailed={isFailed}
				onRetry={polledState.reload}
				elements={elements}
			/>

			{/* the month's card with the schedule card beside it, the row over the view, and the view */}
			<Group className="flex flex-row flex-wrap items-stretch gap-3">
				<ScanCalendarMonthCard
					view={view}
					date={date}
					onDateChange={setDate}
					toNow={() => now ?? new Date()}
					month={month}
					elements={elements}
				/>
				<ScanCalendarScheduleCard
					scanCalendar={scanCalendar}
					actions={actions}
					isPhone={isPhone}
					now={now}
					elements={elements}
				/>
			</Group>
			<ScanCalendarViewRow
				view={view}
				onViewChange={setView}
				date={date}
				deviceTimeZone={actions.deviceTimeZone}
				isPhone={isPhone}
				filterMenu={filterMenu}
				elements={elements}
			/>
			<Group className="flex min-h-0 flex-1 flex-col">{calendar}</Group>

			<ScanCalendarDialogs actions={actions} elements={elements} />
		</Group>
	)
}

// the days the month beside the view marks: the day, the week, or the month in view
function toCompactMonthMarkedDays(view: CalendarView, date: Date): { from: Date; to: Date } {
	if (view === "day") {
		return { from: date, to: date }
	}
	if (view === "week") {
		const from = new Date(date.getFullYear(), date.getMonth(), date.getDate() - date.getDay() + FIRST_DAY)
		return { from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6) }
	}
	return {
		from: new Date(date.getFullYear(), date.getMonth(), 1),
		to: new Date(date.getFullYear(), date.getMonth() + 1, 0),
	}
}
