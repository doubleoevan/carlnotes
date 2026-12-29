import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import type { PodcastEpisodeSearchRow, SearchRow } from "@carlnotes/contracts/search"
import { toCountLabel } from "@carlnotes/contracts/text"
import type { TopicImageUrls } from "@carlnotes/contracts/topicImages"
import type { TopicVideoDialogSurface } from "@carlnotes/contracts/visitAnalytics"
import type { ComponentType, ReactNode } from "react"
import { toTimeAgoLabel } from "../lib/chatMessages"
import { toPodcastEpisodeKindLabel } from "../lib/inspectionTopicPage"
import { toPodcastEpisodeVideoPill } from "../lib/topicVideoDisplay"
import type { PodcastEpisodeVideoButtonProps } from "./PodcastEpisodeVideoButton"
import type { TitleAndDetailsRowProps } from "./TitleAndDetailsRow"
import type { TopicImageLinkProps } from "./TopicImageLink"

export type PublishedResultDetailsProps = {
	kind: "podcastEpisode" | "topicPost"
	path: string
	title: string
	image: TopicImageUrls | null
	// the Topic, whose inspection kind labels a podcast episode Inspection in place of Podcast
	topic: {
		id: string
		name: string
		inspectionKind?: InspectionKind | null
		packageSkill?: TopicImageLinkProps["packageSkill"]
	}
	occurredAt: string | null
	listenerCount?: number | null
	podcastEpisode?: PodcastEpisodeSummary | null
	videoSurface?: TopicVideoDialogSurface
}

export type PublishedResultDetailsElements = {
	TopicImageLink: ComponentType<TopicImageLinkProps>
	KindIcon: ComponentType<Pick<PublishedResultDetailsProps, "kind">>
	DotSeparatedTexts: ComponentType<{ texts: string[] }>
	TopicDetail: ComponentType<Pick<PublishedResultDetailsProps, "topic">>
	FilmButton: ComponentType<PodcastEpisodeVideoButtonProps>
	AudioButton: ComponentType<{ podcastEpisode: PodcastEpisodeSummary }>
}

/** Displays a published episode or Topic Post identically in a search result and a Topic update. */
export function PublishedResultDetails({
	kind,
	path,
	title,
	image,
	topic,
	occurredAt,
	listenerCount,
	podcastEpisode,
	videoSurface,
	elements: { TopicImageLink, KindIcon, DotSeparatedTexts, TopicDetail, FilmButton, AudioButton },
}: PublishedResultDetailsProps & { elements: PublishedResultDetailsElements }): ReactNode {
	const videoButton = videoSurface ? toPodcastEpisodeVideoPill(podcastEpisode, videoSurface) : null
	const age = occurredAt ? toTimeAgoLabel(Date.parse(occurredAt), Date.now()) : ""
	const texts =
		kind === "podcastEpisode"
			? [
					toPodcastEpisodeKindLabel(topic.inspectionKind, topic.packageSkill),
					age,
					toCountLabel(listenerCount ?? 0, "listener"),
				]
			: ["Post", age]
	return (
		<>
			{image ? (
				<TopicImageLink packageSkill={topic.packageSkill} size="thumbnail" name={title} image={image} path={path} />
			) : (
				<KindIcon kind={kind} />
			)}
			<DotSeparatedTexts texts={texts} />
			<TopicDetail topic={topic} />
			{videoButton && <FilmButton {...videoButton} />}
			{podcastEpisode && <AudioButton podcastEpisode={podcastEpisode} />}
		</>
	)
}

type PublishedSearchRow = PodcastEpisodeSearchRow | Extract<SearchRow, { kind: "topicPost" }>

/** Keeps an episode's film availability and a post's thumbnail intact when converting a search record. */
export function toPublishedResultDetails(row: PublishedSearchRow): PublishedResultDetailsProps {
	return {
		kind: row.kind,
		title: row.name,
		path: row.path,
		topic: row.topic,
		occurredAt: row.date,
		listenerCount: row.count,
		podcastEpisode: row.kind === "podcastEpisode" ? row.podcastEpisode : null,
		image: row.kind === "podcastEpisode" ? row.podcastEpisode.image : row.topicPost.image,
	}
}

export type PublishedResultRowProps = PublishedResultDetailsProps &
	Pick<TitleAndDetailsRowProps, "rank" | "onPress" | "titleAside" | "className"> & {
		label?: string
		onOpenTitle?: () => void
		accessibleLabel?: string
	}
export type ResultTitleProps = { onOpenTitle?: () => void; path: string; title: string; accessibleLabel?: string }

/** The complete episode or Topic Post row for search and Topic updates, including its independent playback buttons. */
export function PublishedResultRow({
	rank,
	onPress,
	titleAside,
	className,
	label: resultLabel,
	onOpenTitle,
	accessibleLabel,
	elements,
	...resultDetails
}: PublishedResultRowProps & {
	elements: PublishedResultDetailsElements & {
		Row: ComponentType<TitleAndDetailsRowProps>
		TitleLink: ComponentType<ResultTitleProps>
	}
}) {
	return (
		<elements.Row
			rank={rank}
			onPress={onPress}
			titleAside={titleAside}
			className={className}
			title={
				<elements.TitleLink
					onOpenTitle={onOpenTitle}
					path={resultDetails.path}
					title={resultLabel ?? resultDetails.title}
					accessibleLabel={accessibleLabel}
				/>
			}
			details={<PublishedResultDetails {...resultDetails} elements={elements} />}
		/>
	)
}
