// the app's link to the page that explains Inspections, under a Topic's image and name
import { SITE_URL } from "@carlnotes/contracts/site"
import type { TopicKindFields } from "@carlnotes/contracts/topicKinds"
import {
	TopicExplainerLink as SharedTopicExplainerLink,
	type TopicExplainerLinkElements,
} from "@carlnotes/core/components/TopicExplainerLink"
import { LaunchLink } from "@/components/common/LaunchLink"

// a docs page opens in the app's browser. the link gets a row of its own, as on the web at phone width, because its
// label would wrap beside the image
const TOPIC_EXPLAINER_LINK_ELEMENTS: TopicExplainerLinkElements = {
	Link: ({ label, path, onPress }) => (
		<LaunchLink label={label} href={`${SITE_URL}${path}`} onPress={onPress} className="mt-1.5" />
	),
}

/**
 * Links the page that explains Inspections, under the name of an Inspection, a Skill or the Releases Topic.
 */
export function TopicExplainerLink({ topic }: { topic: TopicKindFields }) {
	return <SharedTopicExplainerLink topic={topic} elements={TOPIC_EXPLAINER_LINK_ELEMENTS} />
}
