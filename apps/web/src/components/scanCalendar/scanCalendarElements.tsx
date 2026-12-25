// the web elements of the Scan Calendar: plain DOM groups and text, the Nightshift button, select, switch and calendar,
// the inspection page's checklist menu, the search result row, and the dialogs a drop, a past Scan or the estimate
// opens

import { toTopicPath } from "@carlnotes/contracts/seo"
import type { ScanCalendarElements } from "@carlnotes/core/components/ScanCalendar"
import type { ScanCalendarScheduleElements } from "@carlnotes/core/components/ScanCalendarScheduleCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { CalendarDays, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react"
import { type ComponentProps, useId, useState } from "react"
import { ConfirmDialog } from "@/components/common/pageDialogs"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { inspectionFilterElements } from "@/components/inspection/InspectionFilter"
import { Button } from "@/components/primitives/button"
import { Calendar } from "@/components/primitives/calendar"
import { Dialog, DialogContent, DialogTitle } from "@/components/primitives/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/primitives/select"
import { Switch } from "@/components/primitives/switch"
import { TopicImage } from "@/components/primitives/topic-image"
import { ResultTitleLink } from "@/components/search/PublishedResultRow"
import { TopicSearchResultDetails } from "@/components/search/TopicSearchResultDetails"
import { DataTable } from "@/components/table/DataTable"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import {
	PAGE_TITLE_CLASS,
	PLAIN_PAGE_BUTTON_CLASS,
	PLAIN_PAGE_BUTTON_ICON_CLASS,
	PLAIN_PAGE_SELECT_CLASS,
	ROW_METADATA_LINE_CLASS,
} from "@/lib/styleClasses"
import { TABLE_COMPACT_ON_PHONE_CLASS } from "@/lib/tableClasses"
import { ScanCalendarScanNote } from "./ScanCalendarScanNote"
import { ScanCalendarScheduleFields } from "./ScanCalendarScheduleFields"

// the Day, Week and Month views' height: the window under the page's header, and never less than eight hours
const CALENDAR_VIEW_HEIGHT_CLASS = "h-[calc(100dvh-12rem)] min-h-[34rem]"

// each button's icon
const BUTTON_ICONS = { previous: ChevronLeft, next: ChevronRight, retry: RotateCcw }

export const WEB_SCAN_CALENDAR_ELEMENTS: ScanCalendarElements = {
	// the page's groups, text and title, with the menu row's icon
	Group: ({ className, children }) => <div className={className}>{children}</div>,
	Text: ({ className, children }) => <p className={className}>{children}</p>,
	Title: ({ children }) => (
		<h1 className={PAGE_TITLE_CLASS}>
			<CalendarDays className="size-6" />
			{children}
		</h1>
	),

	// a button, an icon alone named for a screen reader, and the plain page button that Today and the retry are, whose
	// icon is highlighted
	Button: ({ children, label, variant, icon, onPress }) => {
		const Icon = icon && BUTTON_ICONS[icon]
		return (
			<Button
				variant={variant === "plain" ? "outline" : variant}
				size={children ? "sm" : "icon-sm"}
				className={variant === "plain" ? PLAIN_PAGE_BUTTON_CLASS : undefined}
				aria-label={children ? undefined : label}
				onClick={onPress}
			>
				{Icon && <Icon className={variant === "plain" ? PLAIN_PAGE_BUTTON_ICON_CLASS : undefined} />}
				{children}
			</Button>
		)
	},

	// the view select, a plain page button named for a screen reader, and the Filters menu
	Select: ({ label, value, options, onChange }) => (
		<Select value={value} onValueChange={onChange}>
			<SelectTrigger aria-label={label} className={PLAIN_PAGE_SELECT_CLASS}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent align="end">
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	),
	FilterMenu: inspectionFilterElements,

	// the calendar, whose Day, Week and Month views fill the window under the header, and its entries' parts
	Calendar: (props) => <Calendar {...props} className={props.isCompact ? undefined : CALENDAR_VIEW_HEIGHT_CLASS} />,
	Entry: {
		Box: ({ className, label, children }) => (
			<fieldset aria-label={label} className={cn("m-0 flex", className)}>
				{children}
			</fieldset>
		),
		Title: ({ className, children }) => <span className={cn("truncate", className)}>{children}</span>,
		TopicImage,
	},

	// what a drop and a past Scan open
	ScanNote: ScanCalendarScanNote,
	Confirm: ConfirmDialog,

	// the schedule card's parts
	Schedule: {
		Group: ({ className, children }) => <div className={className}>{children}</div>,
		Text: ({ className, children }) => <p className={className}>{children}</p>,
		Button: ({ children, variant, onPress, isDisabled }) => (
			<Button variant={variant} size="sm" disabled={isDisabled} onClick={onPress}>
				{children}
			</Button>
		),
		TopicRow: ScanCalendarTopicRow,
		ScheduleFields: ScanCalendarScheduleFields,
		Select: ({ label, value, options, isDisabled, onChange }) => (
			<Select value={value} disabled={isDisabled} onValueChange={onChange}>
				<SelectTrigger aria-label={label} className="w-36">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{options.map((option) => (
						<SelectItem key={option.value} value={option.value}>
							{option.label}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		),
		Switch: ScanCalendarSwitch,
		UserLink: ({ user }) => <UserProfileLink user={user} avatarClassName="size-5" className="text-sm" />,
	},

	// the schedule card's estimate, at the card's left, and its breakdown
	Estimate: {
		Button: ({ children, onPress }) => (
			<Button variant="link" className="h-auto p-0 text-sm" onClick={onPress}>
				{children}
			</Button>
		),
		Breakdown: ({ title, onClose, children }) => (
			<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
				<DialogContent className="max-sm:p-4 sm:max-w-xl [&>*]:min-w-0">
					<DialogTitle>{title}</DialogTitle>
					{children}
				</DialogContent>
			</Dialog>
		),
		Table: (props) => <DataTable {...props} className={TABLE_COMPACT_ON_PHONE_CLASS} />,
	},
}

// the loaded Topic with a search result row's content in a tighter layout: the title linked to its page, centered on
// the button that opens its note, with the card's trailing text across from it, then its linked image, kind, counts and
// podcast episode's film and pill with the card's action at the row's end
function ScanCalendarTopicRow({ topic, titleAside, action }: ComponentProps<ScanCalendarScheduleElements["TopicRow"]>) {
	const [isNoteOpen, setIsNoteOpen] = useState(false)
	const path = toTopicPath(topic)
	return (
		<div className="flex flex-col gap-1">
			<div className="flex min-w-0 items-center gap-3">
				<div className="flex min-w-0 flex-1 items-center gap-0.5">
					<ResultTitleLink path={path} title={topic.name} />
					<TopicNotePopover
						topicId={topic.id}
						inspectionKind={topic.inspectionKind}
						isOpen={isNoteOpen}
						onOpenChange={setIsNoteOpen}
					/>
				</div>
				{titleAside}
			</div>
			<div className="flex items-center gap-3">
				<div className={cn(ROW_METADATA_LINE_CLASS, "min-w-0 flex-1")}>
					<TopicImageLink image={topic.image} size="thumbnail" name={topic.name} path={path} />
					<TopicSearchResultDetails
						inspectionKind={topic.inspectionKind}
						viewerCount={topic.viewerCount}
						subscriberCount={topic.subscriberCount}
						latestPodcastEpisode={topic.latestPodcastEpisode}
						videoSurface="calendar"
					/>
				</div>
				{action}
			</div>
		</div>
	)
}

// a switch with its label beside it, as tall as a select so it centers on their row, which a press on either turns
function ScanCalendarSwitch({ label, isChecked, onChange }: ComponentProps<ScanCalendarScheduleElements["Switch"]>) {
	const switchId = useId()
	return (
		<div className="flex h-9 items-center gap-2">
			<Switch id={switchId} checked={isChecked} onCheckedChange={onChange} />
			<label htmlFor={switchId} className="text-foreground text-sm">
				{label}
			</label>
		</div>
	)
}
