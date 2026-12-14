import type { McpViewTopic } from "@carlnotes/contracts/mcpViews"
import { toTopicPath } from "@carlnotes/contracts/seo"
import type { ReactNode } from "react"
import { TopicNameLink } from "@/components/table/TopicNameLink"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { McpViewSubscribeButton } from "./McpViewSubscribeButton"

// the topic, and the action that replaces the host's Follow button, such as the topic widget's link to the topic page
type McpViewTopicHeaderProps = { topic: McpViewTopic; action?: ReactNode }

/**
 * The header an MCP view heads a Topic's rows or cards with: the Topic's image and name, each linked to the Topic's
 * page, and Follow, or the action given in its place.
 */
export function McpViewTopicHeader({ topic, action }: McpViewTopicHeaderProps) {
	return (
		<div className="mb-2 flex items-center justify-between gap-3">
			<span className="flex min-w-0 items-center gap-3">
				<TopicImageLink image={topic.image} size="list" name={topic.name} path={toTopicPath(topic)} />
				<span className="font-display min-w-0 text-lg">
					<TopicNameLink topic={topic} />
				</span>
			</span>
			{action ?? <McpViewSubscribeButton topicId={topic.id} isSubscribed={topic.isSubscribed} />}
		</div>
	)
}
