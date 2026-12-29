// the podcast episode page's header: the episode's own image beside its title and description, which run under the
// image once they pass its bottom, then an inspection Topic's repository line and the topic's byline with the
// reactions, under the image on a phone

import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import { toPodcastEpisodeRepositoryLine } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { EDIT_IMAGE_DIALOG_TITLES } from "@carlnotes/core/lib/topicImageEditor"
import { usePageCommentMentions } from "@carlnotes/core/stores/commentMentionStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "@/components/inspection/InspectionRepositoryLine"
import { CommentMentionBadge } from "@/components/social/CommentMentionBadge"
import { ReactionRow } from "@/components/social/ReactionRow"
import { TopicHeaderImage } from "@/components/topic/TopicImageButton"
import {
	PLAIN_TOPIC_HEADER_GRID_CLASS,
	TOPIC_HEADER_AREA_CLASSES,
	TOPIC_HEADER_ROW_CLASS,
} from "@/lib/pageHeaderClasses"
import { PodcastEpisodeByline } from "./PodcastEpisodeByline"

// the podcast episode page, whether the reader is signed in, for the reactions, and the click on an editor's image
type PodcastEpisodeHeaderProps = {
	podcastEpisodePage: PodcastEpisodePageResponse
	isSignedIn: boolean
	onEditImage: () => void
}

/**
 * Renders the podcast episode's own image beside its title and description, then an inspection Topic's repository line
 * at the podcast episode's commit, then the topic's byline with the reactions.
 */
export function PodcastEpisodeHeader({ podcastEpisodePage, isSignedIn, onEditImage }: PodcastEpisodeHeaderProps) {
	const { podcastEpisode, topic } = podcastEpisodePage
	return (
		<header className={PLAIN_TOPIC_HEADER_GRID_CLASS}>
			<TopicHeaderImage
				inspectionKind={topic.inspectionKind}
				packageSkill={topic.packageSkill}
				image={podcastEpisode.image}
				name={podcastEpisode.title ?? topic.name}
				editLabel={EDIT_IMAGE_DIALOG_TITLES.podcastEpisode}
				onEdit={podcastEpisodePage.canEditPodcastEpisode ? onEditImage : undefined}
			/>
			<h1
				className={cn(TOPIC_HEADER_AREA_CLASSES.title, "font-display text-2xl leading-tight text-balance sm:text-3xl")}
			>
				{podcastEpisode.title}
				<PodcastEpisodeMentionBadge podcastEpisodeId={podcastEpisode.id} />
			</h1>
			<div className={TOPIC_HEADER_AREA_CLASSES.byline}>
				{podcastEpisode.description && <p className="mt-1.5 text-sm sm:mt-0">{podcastEpisode.description}</p>}
				{/* an inspection Topic's repository line over the byline, as the topic page's header shows it. on a phone
				    it and the byline row each move under the image on their own once their line no longer fits beside it */}
				{topic.inspectionRepository && (
					<div className={cn("mt-1.5", TOPIC_HEADER_ROW_CLASS)}>
						<InspectionRepositoryLine
							inspectionRepository={toPodcastEpisodeRepositoryLine(topic.inspectionRepository, podcastEpisode)}
							elements={INSPECTION_REPOSITORY_LINE_ELEMENTS}
						/>
					</div>
				)}
				{/* The 32px reactions already center the 20px credit with 6px above it. Keep that inset when they wrap. */}
				<div
					className={cn(
						"flex flex-wrap items-center gap-x-3",
						topic.inspectionRepository ? "*:min-h-8" : "mt-1.5",
						TOPIC_HEADER_ROW_CLASS,
					)}
				>
					<PodcastEpisodeByline topic={topic} />
					<ReactionRow
						target={{ kind: "podcastEpisode", id: podcastEpisode.id }}
						summary={podcastEpisodePage.reactions}
						isSignedIn={isSignedIn}
					/>
				</div>
			</div>
		</header>
	)
}

// the unseen Comment Mentions in the episode's own thread, as a count right after the title
function PodcastEpisodeMentionBadge({ podcastEpisodeId }: { podcastEpisodeId: string }) {
	const commentMentions = usePageCommentMentions({ kind: "podcastEpisode", id: podcastEpisodeId })
	return (
		<span className="ml-2 inline-flex align-middle">
			<CommentMentionBadge commentMentions={commentMentions} place="title" />
		</span>
	)
}
