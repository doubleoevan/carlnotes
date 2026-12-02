// the podcast episode page's header: the episode's own image beside its title and description, which run under the
// image once they pass its bottom, then the topic's byline with the reactions, under the image on a phone

import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { EDIT_IMAGE_DIALOG_TITLES } from "@carlnotes/core/lib/topicImageEditor"
import { usePageCommentMentions } from "@carlnotes/core/stores/commentMentionStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { CommentMentionBadge } from "@/components/social/CommentMentionBadge"
import { ReactionRow } from "@/components/social/ReactionRow"
import { TopicHeaderImage } from "@/components/topic/TopicImageButton"
import { PLAIN_TOPIC_HEADER_GRID_CLASS, TOPIC_HEADER_AREA_CLASSES } from "@/lib/pageHeaderClasses"
import { PodcastEpisodeByline } from "./PodcastEpisodeByline"

// the podcast episode page, whether the reader is signed in, for the reactions, and the click on an editor's image
type PodcastEpisodeHeaderProps = {
	podcastEpisodePage: PodcastEpisodePageResponse
	isSignedIn: boolean
	onEditImage: () => void
}

/**
 * Renders the podcast episode's own image beside its title and description, then the topic's byline with the reactions.
 */
export function PodcastEpisodeHeader({ podcastEpisodePage, isSignedIn, onEditImage }: PodcastEpisodeHeaderProps) {
	const { podcastEpisode, topic } = podcastEpisodePage
	return (
		<header className={PLAIN_TOPIC_HEADER_GRID_CLASS}>
			<TopicHeaderImage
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
				{/* the byline, the topic's name, and the reactions on one line */}
				<div className="mt-1.5 flex flex-wrap items-center gap-x-3 max-sm:clear-left">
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
