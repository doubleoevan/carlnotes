// the podcast episode page's header: the Subscribe button beside the new topic button, then the episode's own image
// beside its title, with the description, an inspection Topic's repository line, and the byline under it

import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { InspectionRepositoryLine } from "@carlnotes/core/components/InspectionRepositoryLine"
import { toPodcastEpisodeRepositoryLine } from "@carlnotes/core/lib/inspectionRepositoryLine"
import { EDIT_IMAGE_DIALOG_TITLES } from "@carlnotes/core/lib/topicImageEditor"
import { usePageCommentMentions } from "@carlnotes/core/stores/commentMentionStore"
import { cn } from "@carlnotes/nightshift/classNames"
import { Rss } from "lucide-react-native"
import type { ComponentRef, RefObject } from "react"
import { View } from "react-native"
import { INSPECTION_REPOSITORY_LINE_ELEMENTS } from "@/components/inspection/InspectionRepositoryLine"
import { Button } from "@/components/primitives/button"
import { Icon } from "@/components/primitives/icon"
import { Text } from "@/components/primitives/text"
import { CommentMentionBadge } from "@/components/social/CommentMentionBadge"
import { ReactionRow } from "@/components/social/ReactionRow"
import { NewTopicButton } from "@/components/topic/TopicHomeActions"
import { TopicHeaderImage } from "@/components/topic/TopicImageButton"
import {
	PAGE_BUTTON_ROW_CLASS,
	PLAIN_PAGE_BUTTON_CLASS,
	PLAIN_PAGE_BUTTON_ICON_CLASS,
	PLAIN_PAGE_BUTTON_TEXT_CLASS,
} from "@/pageButtonClasses"
import { PodcastEpisodeByline } from "./PodcastEpisodeByline"

/**
 * Draws the podcast episode screen's header: the title beside the image, and the description and the byline under it
 * at full width.
 */
export function PodcastEpisodeHeader({
	page: { podcastEpisode, topic, reactions, canEditPodcastEpisode },
	isSignedIn,
	feedButtonRef,
	onSubscribe,
	onEditImage,
}: {
	page: PodcastEpisodePageResponse
	isSignedIn: boolean
	// the Subscribe button, which the feed dialog returns focus to, and what opens the dialog
	feedButtonRef: RefObject<ComponentRef<typeof View> | null>
	onSubscribe: () => void
	// the press on an editor's image, which opens the image sheet
	onEditImage: () => void
}) {
	return (
		<View className="-mt-1">
			{/* the Subscribe button on the left and the new topic button on the right. the negative margin leaves 16
			    points above the row, under the search bar's margin and the screen's top padding, as the header's margin
			    leaves below it */}
			<View className={PAGE_BUTTON_ROW_CLASS}>
				<Button
					ref={feedButtonRef}
					variant="outline"
					className={PLAIN_PAGE_BUTTON_CLASS}
					accessibilityLabel="Subscribe"
					onPress={onSubscribe}
				>
					{/* the icon alone takes the highlight color, and the button stays plain */}
					<Icon as={Rss} className={PLAIN_PAGE_BUTTON_ICON_CLASS} />
					<Text className={PLAIN_PAGE_BUTTON_TEXT_CLASS}>Subscribe</Text>
				</Button>
				<NewTopicButton />
			</View>
			{/* the podcast episode's own image beside the title, then the description, the repository line, and the byline
			    under it at full width, as the web header shows them at phone width */}
			<View className="mt-4 flex-row items-start gap-4">
				<TopicHeaderImage
					inspectionKind={topic.inspectionKind}
					packageSkill={topic.packageSkill}
					image={podcastEpisode.image}
					name={podcastEpisode.title ?? topic.name}
					editLabel={EDIT_IMAGE_DIALOG_TITLES.podcastEpisode}
					onEdit={canEditPodcastEpisode ? onEditImage : undefined}
				/>
				<View className="min-w-0 flex-1">
					{/* the title, with the count of the unseen mentions in the podcast episode's thread right after it */}
					<View className="min-w-0 flex-row items-start gap-2">
						<Text accessibilityRole="header" className="min-w-0 flex-1 font-display text-2xl leading-tight">
							{podcastEpisode.title}
						</Text>
						<PodcastEpisodeMentionBadge podcastEpisodeId={podcastEpisode.id} />
					</View>
				</View>
			</View>
			{/* the description under the image, from the left edge */}
			{podcastEpisode.description && <Text className="mt-1.5 text-sm">{podcastEpisode.description}</Text>}
			{/* an inspection Topic's repository line at the podcast episode's commit over the byline, as the topic screen
			    shows it */}
			{topic.inspectionRepository && (
				<View className="mt-1.5">
					<InspectionRepositoryLine
						inspectionRepository={toPodcastEpisodeRepositoryLine(topic.inspectionRepository, podcastEpisode)}
						elements={INSPECTION_REPOSITORY_LINE_ELEMENTS}
					/>
				</View>
			)}
			{/* the byline, the topic's name, and the podcast episode's reactions on one line */}
			<View className={cn("flex-row flex-wrap items-center gap-x-3", !topic.inspectionRepository && "mt-1.5")}>
				<PodcastEpisodeByline topic={topic} />
				<ReactionRow
					target={{ kind: "podcastEpisode", id: podcastEpisode.id }}
					summary={reactions}
					isSignedIn={isSignedIn}
				/>
			</View>
		</View>
	)
}

// the unseen Comment Mentions in the podcast episode's own thread, as a count whose press opens the mentions list
function PodcastEpisodeMentionBadge({ podcastEpisodeId }: { podcastEpisodeId: string }) {
	const commentMentions = usePageCommentMentions({ kind: "podcastEpisode", id: podcastEpisodeId })
	return <CommentMentionBadge commentMentions={commentMentions} place="title" />
}
