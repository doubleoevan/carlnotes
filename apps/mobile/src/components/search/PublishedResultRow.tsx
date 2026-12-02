import {
	type PublishedResultDetailsElements,
	type PublishedResultRowProps,
	type ResultTitleProps,
	PublishedResultRow as SharedPublishedResultRow,
} from "@carlnotes/core/components/PublishedResultRow"
import { Mic, PenLine } from "lucide-react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { PodcastEpisodeNumberPill } from "@/components/podcast/PodcastEpisodePill"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { toTouchTargetHitSlop } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { SearchRowTopicLink } from "./SearchRowTopicLink"
import { TitleAndDetailsRow } from "./TitleAndDetailsRow"

const elements = {
	Row: TitleAndDetailsRow,
	TitleLink: ResultTitleLink,
	TopicImageLink,
	DotSeparatedTexts,
	FilmButton: PodcastEpisodeVideoButton,
	AudioButton: PodcastEpisodeNumberPill,
	TopicDetail: SearchRowTopicLink,
	KindIcon: ({ kind }) => (
		<Icon as={kind === "podcastEpisode" ? Mic : PenLine} className="size-4 text-muted-foreground" />
	),
} satisfies PublishedResultDetailsElements & { Row: typeof TitleAndDetailsRow; TitleLink: typeof ResultTitleLink }

/** Uses the Topic updates title styling for every linked result. */
export function ResultTitleLink({ path, title, accessibleLabel }: ResultTitleProps) {
	return (
		<AnchorLink href={path} accessibilityLabel={accessibleLabel ?? title} hitSlop={toTouchTargetHitSlop(20)}>
			<Text numberOfLines={2} className="text-sm font-semibold text-card-foreground">
				{title}
			</Text>
		</AnchorLink>
	)
}

/** Adapts the complete shared row to the platform. */
export function PublishedResultRow(props: PublishedResultRowProps) {
	return <SharedPublishedResultRow {...props} elements={elements} />
}
