// the Filters menu's options, which the search page and its rows share: each finding view's label, and each kind of
// result's label and icon
import type { SearchResultKind } from "@carlnotes/contracts/search"
import { TOPIC_KIND_DEFINITIONS } from "@carlnotes/contracts/topicKinds"
import type { TopicFeedKind } from "@carlnotes/contracts/topics"
import { CircleUserRound, Globe, type LucideIcon, Mic, NotebookPen, Users } from "lucide-react"
import { TOPIC_KIND_ICONS } from "@/components/topic/topicKindIcons"

export { TOPIC_FINDING_FILTER_LABELS } from "@carlnotes/core/lib/topicFeedLabels"

// the filter label and the icon of each kind of Topic, keyed by the kind's name in a search
const topicKindDefinitions = Object.values(TOPIC_KIND_DEFINITIONS)
const topicFilterLabels = Object.fromEntries(
	topicKindDefinitions.map(({ topicFeedKind, filterLabel }) => [topicFeedKind, filterLabel]),
) as Record<TopicFeedKind, string>
const topicFilterIcons = Object.fromEntries(
	topicKindDefinitions.map(({ topicFeedKind, topicKindIcon }) => [topicFeedKind, TOPIC_KIND_ICONS[topicKindIcon]]),
) as Record<TopicFeedKind, LucideIcon>

// each kind of result's label
export const SEARCH_RESULT_KIND_LABELS: Record<SearchResultKind, string> = {
	...topicFilterLabels,
	podcastEpisodes: "Podcasts",
	topicPosts: "Posts",
	findings: "Findings",
	teams: "Teams",
	users: "Cafés",
}

// each kind of result's icon
export const SEARCH_RESULT_KIND_ICON: Record<SearchResultKind, LucideIcon> = {
	...topicFilterIcons,
	podcastEpisodes: Mic,
	topicPosts: NotebookPen,
	findings: Globe,
	teams: Users,
	users: CircleUserRound,
}
