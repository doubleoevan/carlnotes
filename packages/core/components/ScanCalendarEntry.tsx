// one Scan Calendar Entry inside the calendar: its Topic's image at the thumbnail size and its title, in its state's
// look, or the image alone in a narrow column. The calendar's own press opens the entry, so neither the image nor the
// title is a button

import type { ScanCalendarEntry as ScanCalendarEntryRow, ScanCalendarTopic } from "@carlnotes/contracts/scanCalendar"
import { toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { cn } from "@carlnotes/nightshift/classNames"
import {
	type CalendarEntryVariant,
	calendarEntryBoxVariants,
	calendarEntryTitleVariants,
	calendarImageOnlyEntryImageClassName,
} from "@carlnotes/nightshift/components/calendar"
import type { ComponentType, ReactNode } from "react"
import { toScanCalendarEntryStateLabel, toScheduleChangeAuthorLabel } from "../lib/scanCalendarCopy"
import type { TopicImageProps } from "./TopicImage"

// each app's elements: the entry's box with its name for a screen reader, the title's text, and the Topic image
export type ScanCalendarEntryElements = {
	Box: ComponentType<{ className: string; label: string; children: ReactNode }>
	Title: ComponentType<{ className: string; children: string }>
	TopicImage: ComponentType<TopicImageProps>
}

/**
 * Draws an entry with its Topic's image and title in its state's look, muted once its time has ended. An entry with its
 * image alone keeps its Topic's name for a screen reader.
 */
export function ScanCalendarEntry({
	entry,
	topic,
	variant,
	isFailed,
	isMuted,
	isImageOnly,
	elements: { Box, Title, TopicImage },
}: {
	entry: ScanCalendarEntryRow
	topic: ScanCalendarTopic
	variant: CalendarEntryVariant
	isFailed: boolean
	isMuted: boolean
	isImageOnly: boolean
	elements: ScanCalendarEntryElements
}) {
	// the entry's name for a screen reader: its Topic, its state, and who moved or skipped it
	const { scheduleChange } = entry
	const authorLabel = scheduleChange?.author
		? `, ${toScheduleChangeAuthorLabel(scheduleChange.kind, scheduleChange.author.username)}`
		: ""
	const title = toTopicKindDefinition(topic).titlePrefix + topic.name
	const label = `${title}, ${toScanCalendarEntryStateLabel(entry, topic)}${authorLabel}`
	return (
		<Box className={cn(calendarEntryBoxVariants({ variant, isFailed, isMuted, isImageOnly }))} label={label}>
			<TopicImage
				topic={topic}
				image={topic.image}
				size="thumbnail"
				name={topic.name}
				className={isImageOnly ? calendarImageOnlyEntryImageClassName : undefined}
			/>
			{!isImageOnly && <Title className={calendarEntryTitleVariants({ variant })}>{title}</Title>}
		</Box>
	)
}
