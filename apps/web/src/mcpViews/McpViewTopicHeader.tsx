import type { McpViewTopic } from "@carlnotes/contracts/mcpViews"
import { toTopicPath } from "@carlnotes/contracts/seo"
import { TopicNameLink } from "@/components/table/TopicNameLink"
import { TopicImageLink } from "@/components/topic/TopicImageLink"
import { McpViewSubscribeButton } from "./McpViewSubscribeButton"

type McpViewTopicHeaderProps = { topic: McpViewTopic }

/**
 * The header an MCP view heads a Topic's rows or cards with: the Topic's image and name, each linked to the Topic's
 * page, and the host’s Follow button for a signed-in reader.
 */
export function McpViewTopicHeader({ topic }: McpViewTopicHeaderProps) {
	return (
		<div className="mb-2 flex items-center justify-between gap-3">
			<span className="flex min-w-0 items-center gap-3">
				<TopicImageLink
					isBadgeIconOnly
					packageSkill={topic.packageSkill}
					image={topic.image}
					size="list"
					name={topic.name}
					path={toTopicPath(topic)}
				/>
				<span className="font-display min-w-0 text-lg">
					<TopicNameLink topic={topic} />
				</span>
			</span>
			<McpViewSubscribeButton topicId={topic.id} isSubscribed={topic.isSubscribed} />
		</div>
	)
}
