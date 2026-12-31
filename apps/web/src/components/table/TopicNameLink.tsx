import { toTopicPath } from "@carlnotes/contracts/seo"
import type { TableTopic } from "@carlnotes/core/lib/tableElements"
import { cn } from "@carlnotes/nightshift/classNames"
import type { ComponentProps, ComponentType, ReactNode } from "react"
import { AnchorLink } from "@/components/common/AnchorLink"
import { PageUpdateCountBadge } from "@/components/common/UpdateCountBadge"
import { PodcastEpisodePlayButton } from "@/components/podcast/PodcastEpisodePlayButton"
import { PLAY_BUTTON_TILE_CLASS, STANDALONE_LINK_CLASS } from "@/lib/styleClasses"

// the link the name opens the topic through: the site's page by default, or an MCP view's own link
type TopicLinkElement = ComponentType<{ topicId: string; href: string; className?: string; children: ReactNode }>

/**
 * A topic's name in a topic table, linking to its page, with the user's update count
 * and the play button of its latest podcast episode beside the name.
 */
export function TopicNameLink({
	topic,
	TopicLink = TopicPageLink,
}: {
	topic: TableTopic
	TopicLink?: TopicLinkElement
}) {
	return (
		<span className="flex items-center gap-2">
			{/* Keep the invitation target inside the row and clear of the Topic link. */}
			<span className={cn("relative min-w-0", topic.pendingTopicInvite && "flex items-center gap-2")}>
				<TopicLink
					topicId={topic.id}
					href={toTopicPath(topic)}
					className={cn(STANDALONE_LINK_CLASS, topic.pendingTopicInvite && "flex items-center pointer-coarse:min-h-12")}
				>
					{topic.name}
				</TopicLink>
				<PageUpdateCountBadge topicId={topic.id} pendingTopicInvite={topic.pendingTopicInvite} />
			</span>

			{/* the latest podcast episode's play button */}
			{topic.latestPodcastEpisode && (
				<PodcastEpisodePlayButton podcastEpisode={topic.latestPodcastEpisode} className={PLAY_BUTTON_TILE_CLASS} />
			)}
		</span>
	)
}

// a link to the topic's page on the site
function TopicPageLink({ href, className, children }: ComponentProps<TopicLinkElement>) {
	return (
		<AnchorLink href={href} className={className}>
			{children}
		</AnchorLink>
	)
}
