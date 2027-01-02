// the link under a Topic's name to the page that explains the Topic's kind
import { type TopicKindFields, toTopicKind, toTopicKindDefinition } from "@carlnotes/contracts/topicKinds"
import type { ComponentType } from "react"
import { visitAction } from "../lib/visitActions"

// each app's link with the launch icon after its label
export type TopicExplainerLinkElements = {
	Link: ComponentType<{ label: string; path: string; onPress: () => void }>
}

/**
 * Links to the page that explains Inspections, for an Inspection, a Skill and the Releases Topic.
 * An ordinary Topic has no such link.
 */
export function TopicExplainerLink({
	topic,
	elements: { Link },
}: {
	topic: TopicKindFields
	elements: TopicExplainerLinkElements
}) {
	const { explainerLink } = toTopicKindDefinition(topic)
	return (
		explainerLink && (
			<Link
				label={explainerLink.linkLabel}
				path={explainerLink.docsPath}
				onPress={() => visitAction("visit_explainer_opened", { topicKind: toTopicKind(topic) })}
			/>
		)
	)
}
