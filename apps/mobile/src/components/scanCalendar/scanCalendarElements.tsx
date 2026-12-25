// the app's elements of the Scan Calendar: native views and text, the Nightshift button, select, switch and calendar,
// the inspection screen's checklist menu, the search result row, and the sheets and alert a drop, a past Scan or the
// estimate opens

import { toTopicPath } from "@carlnotes/contracts/seo"
import type { ScanCalendarElements } from "@carlnotes/core/components/ScanCalendar"
import type { ScanCalendarScheduleElements } from "@carlnotes/core/components/ScanCalendarScheduleCard"
import { cn } from "@carlnotes/nightshift/classNames"
import { CalendarDays, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react-native"
import { type ComponentProps, useState } from "react"
import { View } from "react-native"
import { ChoiceSelect } from "@/components/common/ChoiceSelect"
import { ConfirmDialog } from "@/components/common/ConfirmDialog"
import { PreferenceSwitch } from "@/components/common/PreferenceSwitch"
import { Sheet } from "@/components/common/Sheet"
import { UserProfileLink } from "@/components/common/UserProfileLink"
import { inspectionFilterElements } from "@/components/inspection/InspectionFilter"
import { PageHeading } from "@/components/layout/PageScreen"
import { Button } from "@/components/primitives/button"
import { Calendar } from "@/components/primitives/calendar"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TopicImage } from "@/components/primitives/topic-image"
import { ResultTitleLink } from "@/components/search/PublishedResultRow"
import { TopicSearchResultDetails } from "@/components/search/TopicSearchResultDetails"
import { DataTable } from "@/components/table/DataTable"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { TopicNotePopover } from "@/components/topic/TopicNotePopover"
import {
	PLAIN_PAGE_BUTTON_CLASS,
	PLAIN_PAGE_BUTTON_ICON_CLASS,
	PLAIN_PAGE_BUTTON_TEXT_CLASS,
} from "@/pageButtonClasses"
import { ScanCalendarScanNote } from "./ScanCalendarScanNote"
import { ScanCalendarScheduleFields } from "./ScanCalendarScheduleFields"

// the Day, Week and Month views' height inside the scrolling screen, about eight hours of the grid
const CALENDAR_VIEW_HEIGHT_CLASS = "h-[34rem]"

// each button's icon
const BUTTON_ICONS = { previous: ChevronLeft, next: ChevronRight, retry: RotateCcw }

export const MOBILE_SCAN_CALENDAR_ELEMENTS: ScanCalendarElements = {
	// the screen's groups, text and heading, with the menu row's icon
	Group: ({ className, children }) => <View className={className}>{children}</View>,
	Text: ({ className, children }) => <Text className={className}>{children}</Text>,
	Title: ({ children }) => <PageHeading title={children} icon={CalendarDays} />,

	// a button, an icon alone named for a screen reader, and the plain page button that Today and the retry are, whose
	// icon is highlighted
	Button: ({ children, label, variant, icon, onPress }) => {
		const ButtonIcon = icon && BUTTON_ICONS[icon]
		return (
			<Button
				variant={variant === "plain" ? "outline" : variant}
				size={children ? "sm" : "icon-sm"}
				className={variant === "plain" ? PLAIN_PAGE_BUTTON_CLASS : undefined}
				accessibilityLabel={label}
				onPress={onPress}
			>
				{ButtonIcon && (
					<Icon as={ButtonIcon} className={variant === "plain" ? PLAIN_PAGE_BUTTON_ICON_CLASS : undefined} />
				)}
				{children && <Text className={variant === "plain" ? PLAIN_PAGE_BUTTON_TEXT_CLASS : undefined}>{children}</Text>}
			</Button>
		)
	},

	// the view select, a plain page button named for a screen reader, and the Filters menu
	Select: (props) => <ChoiceSelect {...props} triggerVariant="plain" />,
	FilterMenu: inspectionFilterElements,

	// the calendar, whose Day, Week and Month views take a fixed height in the scrolling screen, and its entries' parts
	Calendar: (props) => <Calendar {...props} className={props.isCompact ? undefined : CALENDAR_VIEW_HEIGHT_CLASS} />,
	Entry: {
		// the box fills its slot and centers its image there, as the web's entry does
		Box: ({ className, label, children }) => (
			<View accessible accessibilityLabel={label} className={cn("flex-1 flex-row", className)}>
				{children}
			</View>
		),
		Title: ({ className, children }) => (
			<Text numberOfLines={1} className={className}>
				{children}
			</Text>
		),
		TopicImage,
	},

	// what a drop and a past Scan open
	ScanNote: ScanCalendarScanNote,
	Confirm: ConfirmDialog,

	// the schedule card's parts
	Schedule: {
		Group: ({ className, children }) => <View className={className}>{children}</View>,
		Text: ({ className, children }) => <Text className={className}>{children}</Text>,
		Button: ({ children, variant, onPress, isDisabled }) => (
			<Button variant={variant} size="sm" accessibilityLabel={children} disabled={isDisabled} onPress={onPress}>
				<Text>{children}</Text>
			</Button>
		),
		TopicRow: ScanCalendarTopicRow,
		ScheduleFields: ScanCalendarScheduleFields,
		Select: (props) => <ChoiceSelect {...props} />,
		Switch: ({ label, isChecked, onChange }) => (
			<View className="flex-row items-center justify-between gap-2">
				<Text className="text-sm text-foreground">{label}</Text>
				<PreferenceSwitch label={label} isChecked={isChecked} onChange={onChange} />
			</View>
		),
		UserLink: UserProfileLink,
	},

	// the header's estimate and its breakdown in a sheet
	Estimate: {
		Button: ({ children, onPress }) => (
			<Button variant="link" size="sm" className="h-auto px-0" accessibilityLabel={children} onPress={onPress}>
				<Text className="text-sm">{children}</Text>
			</Button>
		),
		Breakdown: ({ title, onClose, children }) => (
			<Sheet title={title} onClose={onClose}>
				{children}
			</Sheet>
		),
		Table: (props) => <DataTable {...props} isCompact />,
	},
}

// the loaded Topic with a search result row's content in a tighter layout: the title linked to its screen, centered on
// the button that opens its note, with the card's trailing text across from it, then its linked image, kind, counts and
// podcast episode's film and pill with the card's action at the row's end
function ScanCalendarTopicRow({ topic, titleAside, action }: ComponentProps<ScanCalendarScheduleElements["TopicRow"]>) {
	const [isNoteOpen, setIsNoteOpen] = useState(false)
	const path = toTopicPath(topic)
	return (
		<View className="gap-1">
			<View className="min-w-0 flex-row items-center gap-3">
				<View className="min-w-0 flex-1 flex-row items-center gap-0.5">
					<ResultTitleLink path={path} title={topic.name} />
					<TopicNotePopover
						topicId={topic.id}
						inspectionKind={topic.inspectionKind}
						isOpen={isNoteOpen}
						onOpenChange={setIsNoteOpen}
					/>
				</View>
				{titleAside}
			</View>
			<View className="flex-row items-center gap-3">
				<View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
					<TopicImageLink image={topic.image} size="thumbnail" name={topic.name} path={path} />
					<TopicSearchResultDetails
						inspectionKind={topic.inspectionKind}
						viewerCount={topic.viewerCount}
						subscriberCount={topic.subscriberCount}
						latestPodcastEpisode={topic.latestPodcastEpisode}
						videoSurface="calendar"
					/>
				</View>
				{action}
			</View>
		</View>
	)
}
