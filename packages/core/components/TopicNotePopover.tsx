import type { TopicResponse } from "@carlnotes/contracts/topics"
import type { ComponentType, ReactNode } from "react"
import { TOPIC_NOTE_UNAVAILABLE_TEXT, useTopicNote } from "../hooks/useTopicNote"
import { toTopicInfoTitle } from "../lib/inspectionTopicPage"

// the platform elements of a row's Topic note: the note icon with what it opens, a popover on the web and a sheet in
// the app under the note's title, the Topic's note itself, which closes the note on a press of its link to the Topic's page, the line an
// unavailable Topic shows, and the placeholder while the Topic loads
export type TopicNotePopoverElements = {
	Frame: ComponentType<{ title: string; isOpen: boolean; onOpenChange: (isOpen: boolean) => void; children: ReactNode }>
	TopicInfo: ComponentType<{ topic: TopicResponse; onClose: () => void }>
	Unavailable: ComponentType<{ children: ReactNode }>
	Loading: ComponentType
}

/**
 * A Topic's note under its note icon, for a row that holds only the Topic's id. The Topic loads once the note opens.
 * The row around it opens the note too, through isOpen and onOpenChange. The row's inspection kind titles the note
 * before the Topic loads.
 */
export function TopicNotePopover({
	topicId,
	inspectionKind,
	userId,
	isOpen,
	onOpenChange,
	elements: { Frame, TopicInfo, Unavailable, Loading },
}: {
	topicId: string
	// the row's inspection kind, null or absent on any other Topic
	inspectionKind?: TopicResponse["inspectionKind"]
	// who reads the note, or null for a visitor
	userId: string | null
	isOpen: boolean
	onOpenChange: (isOpen: boolean) => void
	elements: TopicNotePopoverElements
}) {
	const { topic, isUnavailable } = useTopicNote({ topicId, userId, isOpen })
	return (
		<Frame title={toTopicInfoTitle(topic ?? { inspectionKind })} isOpen={isOpen} onOpenChange={onOpenChange}>
			{topic ? (
				<TopicInfo topic={topic} onClose={() => onOpenChange(false)} />
			) : isUnavailable ? (
				<Unavailable>{TOPIC_NOTE_UNAVAILABLE_TEXT}</Unavailable>
			) : (
				<Loading />
			)}
		</Frame>
	)
}
