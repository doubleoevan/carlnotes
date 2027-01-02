// the sheets a Topic screen's actions menu opens: Edit topic, Edit film, Edit podcast, Team Up, Share, the profile's
// featured topics, and an admin's Transfer inspection, as the web's dialogs of the Topic page
import { showClientError } from "@carlnotes/client/apiClient"
import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { usePodcastEpisodeEditorPage } from "@carlnotes/core/hooks/useEditorPage"
import { toTopicPageEditablePodcastEpisodes, toTopicVideoEditableImage } from "@carlnotes/core/lib/podcastEpisodeEditor"
import { REQUEST_FAILED_TEXT } from "@carlnotes/core/lib/sessionCopy"
import { ProfileRankDialog } from "@/components/common/RankDialog"
import { EditPodcastEpisodeDialog } from "@/components/podcast/EditPodcastEpisodeDialog"
import { ShareTopicSheet } from "@/components/share/ShareTopic"
import { AddTopicToTeamDialog } from "@/components/team/AddTopicToTeamDialog"
import { EditImageDialog } from "./EditImageDialog"
import { EditTopicDialog } from "./TopicEditorChoiceSheet"
import { TopicTransferDialog } from "./TopicTransferDialog"

/**
 * The sheets the Topic's actions menu opens, one at a time.
 */
export type TopicDialog =
	| "edit"
	| "edit-film"
	| "edit-podcast"
	| "add-topic-to-team"
	| "share"
	| "rank-profile"
	| "transfer"

/**
 * Keeps the chosen sheet mounted independently of the menu that opened it: Edit topic, Edit film, Edit podcast, Team
 * Up, Share, the profile's featured topics, and Transfer inspection.
 */
export function TopicDialogs({
	topic,
	dialog,
	onClose,
	onRefresh,
}: {
	topic: TopicResponse
	dialog: TopicDialog | null
	onClose: () => void
	onRefresh: () => void
}) {
	// the podcast episodes that Edit film and Edit podcast edit, for a user who may edit them
	const { topicVideoPodcastEpisode, latestPodcastEpisode } = toTopicPageEditablePodcastEpisodes(topic)
	return (
		<>
			{/* the image sheet of the topic's latest film, which the actions menu's Edit film opens, and the Edit podcast
			    sheet of the topic's latest podcast episode */}
			{dialog === "edit-film" && topicVideoPodcastEpisode && (
				<PodcastEpisodeEditorDialog
					dialog={dialog}
					podcastEpisode={topicVideoPodcastEpisode}
					onPodcastEpisodeChanged={onRefresh}
					onClose={() => onClose()}
				/>
			)}
			{dialog === "edit-podcast" && latestPodcastEpisode && (
				<PodcastEpisodeEditorDialog
					dialog={dialog}
					podcastEpisode={latestPodcastEpisode}
					onPodcastEpisodeChanged={onRefresh}
					onClose={() => onClose()}
				/>
			)}
			{dialog === "edit" && (
				<EditTopicDialog
					topic={topic}
					onClose={() => onClose()}
					onTopicSaved={onRefresh}
					onTopicImageChanged={onRefresh}
				/>
			)}
			{dialog === "add-topic-to-team" && (
				<AddTopicToTeamDialog topic={topic} onTopicTeamsChanged={onRefresh} onClose={() => onClose()} />
			)}
			{dialog === "share" && <ShareTopicSheet topic={topic} onClose={() => onClose()} />}
			{dialog === "rank-profile" && (
				<ProfileRankDialog
					rankedNoun="topics"
					pageItem={{ id: topic.id, label: topic.name }}
					onClose={() => onClose()}
				/>
			)}
			{dialog === "transfer" && <TopicTransferDialog topicId={topic.id} onClose={() => onClose()} />}
		</>
	)
}

// the option's sheet, the podcast episode it edits, the call after a save or a new film image, and the close
type PodcastEpisodeEditorDialogProps = {
	dialog: Extract<TopicDialog, "edit-film" | "edit-podcast">
	podcastEpisode: PodcastEpisode
	onPodcastEpisodeChanged: () => void
	onClose: () => void
}

// the Edit film or Edit podcast sheet on the topic screen, which opens once the podcast episode's page loads with the
// editor's view of the podcast episode and its film. a page that does not load reports it and closes
function PodcastEpisodeEditorDialog({
	dialog,
	podcastEpisode,
	onPodcastEpisodeChanged,
	onClose,
}: PodcastEpisodeEditorDialogProps) {
	const podcastEpisodePage = usePodcastEpisodeEditorPage({
		podcastEpisode,
		onLoadFailed: () => {
			showClientError(REQUEST_FAILED_TEXT)
			onClose()
		},
	})
	if (!podcastEpisodePage) {
		return null
	}
	return dialog === "edit-film" ? (
		<EditImageDialog
			editableImage={toTopicVideoEditableImage(podcastEpisodePage)}
			onImageChanged={onPodcastEpisodeChanged}
			onClose={onClose}
		/>
	) : (
		<EditPodcastEpisodeDialog
			podcastEpisodePage={podcastEpisodePage}
			onPodcastEpisodeChanged={onPodcastEpisodeChanged}
			onClose={onClose}
		/>
	)
}
