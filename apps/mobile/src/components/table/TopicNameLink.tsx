import type { TableTopic } from "@carlnotes/core/lib/tableElements"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PageUpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { PodcastEpisodePlayButton } from "@/components/podcast/PodcastEpisodePlayButton"
import { Text } from "@/components/primitives/text"

/**
 * Shares a table's linked Topic name and latest podcast play button.
 */
export function TopicNameLink({ topic }: { topic: TableTopic }) {
	return (
		<View className="min-w-0 flex-row flex-wrap items-center gap-2">
			{/* Size the cell from the wrapped name, even when the Invited line follows it. */}
			<AnchorLink
				href={{ pathname: "/topics/[topicId]", params: { topicId: topic.id } }}
				accessibilityLabel={`Open ${topic.name}`}
				className="min-h-12 min-w-12 flex-1 justify-center active:opacity-75"
			>
				<Text className="text-sm text-link">{topic.name}</Text>
			</AnchorLink>
			{/* Reserve room for the touch areas around the compact badge and play button. */}
			<PageUpdateCountBadge topicId={topic.id} pendingTopicInvite={topic.pendingTopicInvite} className="m-3" />
			{topic.latestPodcastEpisode ? (
				<View className="size-12 items-center justify-center">
					<PodcastEpisodePlayButton podcastEpisode={topic.latestPodcastEpisode} />
				</View>
			) : null}
		</View>
	)
}
