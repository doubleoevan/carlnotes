import {
	type PublishedResultDetailsElements,
	type PublishedResultDetailsProps,
	type PublishedResultRowProps,
	type ResultTitleProps,
	PublishedResultDetails as SharedPublishedResultDetails,
	PublishedResultRow as SharedPublishedResultRow,
} from "@carlnotes/core/components/PublishedResultRow"
import { Mic, PenLine } from "lucide-react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { DotSeparatedTexts } from "@/components/common/DotSeparatedTexts"
import { PodcastEpisodeNumberPill } from "@/components/podcast/PodcastEpisodePill"
import { PodcastEpisodeVideoButton } from "@/components/podcast/PodcastEpisodeVideoButton"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { SearchRowTopicDetail } from "./SearchRowTopicDetail"
import { TitleAndDetailsRow } from "./TitleAndDetailsRow"

const elements = {
	Row: TitleAndDetailsRow,
	TitleLink: ResultTitleLink,
	TopicImageLink,
	DotSeparatedTexts,
	FilmButton: PodcastEpisodeVideoButton,
	AudioButton: PodcastEpisodeNumberPill,
	TopicDetail: SearchRowTopicDetail,
	KindIcon: ({ kind }) => {
		const Icon = kind === "podcastEpisode" ? Mic : PenLine
		return <Icon className="size-[18px] shrink-0" aria-label={kind === "podcastEpisode" ? "Podcast episode" : "Post"} />
	},
} satisfies PublishedResultDetailsElements & { Row: typeof TitleAndDetailsRow; TitleLink: typeof ResultTitleLink }

/** Adapts the shared metadata line to the platform's existing Topic link and playback buttons. */
export function PublishedResultDetails(props: PublishedResultDetailsProps) {
	return <SharedPublishedResultDetails {...props} elements={elements} />
}

/** Uses the Topic updates title styling for every linked result. */
export function ResultTitleLink({
	path: resultPath,
	title: resultTitle,
	accessibleLabel,
	onOpenTitle,
}: ResultTitleProps) {
	return (
		<AnchorLink
			onClick={onOpenTitle}
			href={resultPath}
			aria-label={accessibleLabel}
			className="text-foreground line-clamp-2 max-w-full text-left text-sm font-semibold whitespace-normal hover:underline"
		>
			{resultTitle}
		</AnchorLink>
	)
}

/** Adapts the complete shared row to the platform. */
export function PublishedResultRow(props: PublishedResultRowProps) {
	return <SharedPublishedResultRow {...props} elements={elements} />
}
