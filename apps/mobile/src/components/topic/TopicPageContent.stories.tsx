import { INSPECTION_STORY_TOPIC_FIELDS } from "@carlnotes/core/lib/inspectionTopicPageStories"
import { RELEASES_STORY_TOPIC } from "@carlnotes/core/lib/releasesTopicStories"
import { SKILL_STORY_PAGE } from "@carlnotes/core/lib/skillTopicStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { TopicPageContent } from "./TopicPageContent"
import { STORY_TOPIC_FEED_HANDLERS } from "./topicFeedStories"
import { STORY_FILM_TOPIC_PAGE, STORY_TOPIC_PAGE, TopicPageStoryProvider } from "./topicPageStories"

// the complete page keeps network reads and Finding writes inert
const meta: Meta<typeof TopicPageContent> = {
	title: "Topic/TopicPageContent",
	component: TopicPageContent,
	parameters: { webReference: "apps/web/src/pages/TopicPage.tsx at 375px" },
	args: {
		topic: STORY_TOPIC_PAGE,
		findings: STORY_TOPIC_PAGE.findings,
		state: { handlers: STORY_TOPIC_FEED_HANDLERS, pendingChanges: [], isReheating: false },
		onRefresh: () => undefined,
		onScanned: async () => undefined,
	},
	decorators: [
		(Story, { args }) => (
			<TopicPageStoryProvider topic={args.topic}>
				<View className="w-full flex-1">
					<Story />
				</View>
			</TopicPageStoryProvider>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

export const SkillPage: Story = {
	args: { topic: SKILL_STORY_PAGE, findings: SKILL_STORY_PAGE.findings },
	parameters: { webReference: "Topic/SkillTopicSection/SkillPage at 375px" },
}

// the Releases Topic's page, with the explainer link under its name, its Findings and its notes
export const ReleasesTopicPage: Story = {
	args: { topic: RELEASES_STORY_TOPIC, findings: RELEASES_STORY_TOPIC.findings },
	parameters: { webReference: "Topic/SkillTopicSection/ReleasesTopicPage at 375px" },
}

// every section in the page's order: the film cards, the podcast player, the findings, the comment thread, the Topic
// Posts, then the cards with the podcast episodes list
export const EverySection: Story = {
	args: { topic: STORY_FILM_TOPIC_PAGE, findings: STORY_FILM_TOPIC_PAGE.findings },
}

// an inspection Topic: the repository line as the header's description, Inspect in Brew's place, and the Inspection
// Findings under the podcast in the Topic findings' place
export const InspectionTopic: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, ...INSPECTION_STORY_TOPIC_FIELDS, canStartInspection: true }, findings: [] },
}
