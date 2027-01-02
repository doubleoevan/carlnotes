import type { TopicPodcast } from "@carlnotes/contracts/podcast"
import {
	FULL_PODCAST_EPISODE_MINUTES,
	SHORT_PODCAST_EPISODE_MINUTES,
	toPodcastEpisodeName,
} from "@carlnotes/contracts/podcastEpisodes"
import { type TopicKindFields, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import { cn } from "@carlnotes/nightshift/classNames"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Switch } from "@/components/primitives/switch"
import { STANDALONE_LINK_CLASS } from "@/lib/styleClasses"

// the switch's id for its field label, the topic's kind and podcast, whether the switch is on, whether the user owns
// the topic, and the switch's change callback
type PodcastSwitchProps = {
	podcastSwitchId: string
	topic: TopicKindFields
	topicPodcast: TopicPodcast
	isPodcastEnabled: boolean
	isTopicOwner: boolean
	onPodcastChange: (isPodcastEnabled: boolean) => void
}

/**
 * The podcast switch. A topic without full podcast episodes also has the free plan's line and the owner's plans link.
 */
export function PodcastSwitch({
	podcastSwitchId,
	topic,
	topicPodcast,
	isPodcastEnabled,
	isTopicOwner,
	onPodcastChange,
}: PodcastSwitchProps) {
	// name the podcast and its schedule in the words of the topic's kind
	const { podcastName, startButton } = toTopicKindDefinition(topic)
	const recordingScheduleLine = `${toPodcastEpisodeName(podcastName)} after every ${startButton.startLabel.toLowerCase()}`
	return (
		<div className="flex items-center justify-between gap-3">
			<div className="flex flex-col gap-0.5">
				{/* whether the podcast is on */}
				<span className="text-muted-foreground">
					{isPodcastEnabled ? recordingScheduleLine : `${podcastName} is off`}
				</span>
				{/* the free plan's short podcast episode, and the owner's link to the plans page */}
				{!topicPodcast.hasFullPodcastEpisodes && (
					<span className="text-muted-foreground text-xs">
						{`The free plan keeps each topic's latest ${SHORT_PODCAST_EPISODE_MINUTES}-minute podcast episode`}
					</span>
				)}
				{!topicPodcast.hasFullPodcastEpisodes && isTopicOwner && (
					<AnchorLink href="/plans" className={cn(STANDALONE_LINK_CLASS, "text-xs")}>
						{`Upgrade for ${FULL_PODCAST_EPISODE_MINUTES}-minute podcast episodes, every one kept`}
					</AnchorLink>
				)}
			</div>
			{/* the switch */}
			<Switch
				id={podcastSwitchId}
				checked={isPodcastEnabled}
				onCheckedChange={onPodcastChange}
				className="h-7.5 w-13 [&>span]:size-6"
			/>
		</div>
	)
}
