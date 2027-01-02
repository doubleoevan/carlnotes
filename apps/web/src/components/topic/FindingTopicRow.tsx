// the web's row of a Topic in a Finding's popup
import {
	type FindingTopicRowElements,
	type FindingTopicRowProps,
	FindingTopicRow as SharedFindingTopicRow,
} from "@carlnotes/core/components/FindingTopicRow"
import { cn } from "@carlnotes/nightshift/classNames"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PodcastEpisodePlayButton } from "@/components/podcast/PodcastEpisodePlayButton"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"
import { TopicImageLink } from "./TopicImageLink"

const FINDING_TOPIC_ROW_ELEMENTS: FindingTopicRowElements = {
	Group: ({ className, children }) => <div className={className}>{children}</div>,
	ImageLink: TopicImageLink,
	NameLink: ({ path, name, onOpen }) => (
		<AnchorLink
			href={path}
			onClick={onOpen}
			className={cn(STANDALONE_LINK_CLASS, "min-w-0 text-sm font-semibold break-words")}
		>
			{name}
		</AnchorLink>
	),
	PlayButton: PodcastEpisodePlayButton,
	VideoButton: PodcastEpisodeVideoButton,
}

/**
 * Shows a Topic in a Finding's popup: its image, its name, its play button and film button, and its byline.
 */
export function FindingTopicRow(props: FindingTopicRowProps) {
	return <SharedFindingTopicRow {...props} elements={FINDING_TOPIC_ROW_ELEMENTS} />
}
