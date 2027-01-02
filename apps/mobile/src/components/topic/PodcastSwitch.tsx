import { FULL_PODCAST_EPISODE_MINUTES, SHORT_PODCAST_EPISODE_MINUTES } from "@carlnotes/contracts/podcastEpisodes"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { usePurchaseOffers } from "@carlnotes/core/stores/purchaseOffersStore"
import { PlansLink } from "@/components/account/PlansLink"
import { LabeledSwitch } from "@/components/common/LabeledSwitch"
import { Text } from "@/components/primitives/text"

/**
 * Shows the Podcast switch, and the free plan's limit if the Topic has no full podcast episodes.
 * An owner who can buy a plan also gets a link to the Plans screen.
 */
export function PodcastSwitch({
	topicPodcast,
	isPodcastEnabled,
	isTopicOwner,
	onPodcastChange,
}: {
	topicPodcast: NonNullable<TopicResponse["podcast"]>
	isPodcastEnabled: boolean
	isTopicOwner: boolean
	onPodcastChange: (isPodcastEnabled: boolean) => void
}) {
	const { canPurchase } = usePurchaseOffers()
	return (
		<>
			<LabeledSwitch
				label="Podcast"
				isChecked={isPodcastEnabled}
				isDisabled={!isTopicOwner}
				onChange={onPodcastChange}
			/>
			{/* the free plan's short podcast episode, and the owner's link to the Plans screen */}
			{!topicPodcast.hasFullPodcastEpisodes && (
				<Text className="text-xs text-muted-foreground">
					{`The free plan keeps each topic's latest ${SHORT_PODCAST_EPISODE_MINUTES}-minute podcast episode`}
				</Text>
			)}
			{!topicPodcast.hasFullPodcastEpisodes && isTopicOwner && canPurchase && (
				<PlansLink
					label={`Upgrade for ${FULL_PODCAST_EPISODE_MINUTES}-minute podcast episodes, every one kept`}
					className="text-xs"
				/>
			)}
		</>
	)
}
