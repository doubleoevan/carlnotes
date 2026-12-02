import {
	type PodcastEpisodeBylineTopic,
	PodcastEpisodeByline as SharedPodcastEpisodeByline,
} from "@carlnotes/core/components/PodcastEpisodeByline"
import { View } from "react-native"
import { AnchorLink } from "@/components/common/AnchorLink"
import { Text } from "@/components/primitives/text"
import { TopicByline } from "@/components/topic/TopicByline"

function TopicOwnerCredit(props: { topic: PodcastEpisodeBylineTopic; label: string }) {
	return <TopicByline {...props} isPage />
}
function TopicLink({ prefix, href, name }: { prefix: string; href: string; name: string }) {
	return (
		<AnchorLink href={href} accessibilityLabel={`Open ${name}`} className="min-h-12 min-w-12 shrink justify-center">
			<Text className="text-sm text-muted-foreground">
				{prefix}
				<Text className="text-sm text-link">{name}</Text>
			</Text>
		</AnchorLink>
	)
}

/** Adapts the shared recording credit to the episode page and film dialog. */
export function PodcastEpisodeByline({ topic }: { topic: PodcastEpisodeBylineTopic }) {
	return (
		<View className="min-w-0 shrink flex-row flex-wrap items-center gap-x-1">
			<SharedPodcastEpisodeByline topic={topic} TopicOwnerCredit={TopicOwnerCredit} TopicLink={TopicLink} />
		</View>
	)
}
