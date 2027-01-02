// the web's link right under a Topic's name to the docs page that explains Inspections
import type { TopicKindFields } from "@carlnotes/contracts/topicKinds"
import {
	TopicExplainerLink as SharedTopicExplainerLink,
	type TopicExplainerLinkElements,
} from "@carlnotes/core/components/TopicExplainerLink"
import { LaunchLink } from "@/components/common/LaunchLink"

const TOPIC_EXPLAINER_LINK_ELEMENTS: TopicExplainerLinkElements = {
	Link: ({ label, path, onPress }) => <LaunchLink label={label} href={path} onClick={onPress} />,
}

/**
 * Links the page that explains Inspections, under the name of an Inspection, a Skill and Releases.
 */
export function TopicExplainerLink({ topic }: { topic: TopicKindFields }) {
	return <SharedTopicExplainerLink topic={topic} elements={TOPIC_EXPLAINER_LINK_ELEMENTS} />
}
