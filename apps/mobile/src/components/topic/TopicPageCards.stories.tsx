import { INSPECTION_STORY_TOPIC_FIELDS } from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { STORY_TOPIC_PAGE, TopicPageStoryProvider } from "@/components/topic/topicPageStories"
import { TopicPageCards } from "./TopicPageCards"

// the complete fixture exercises the matching web card without account requests
const meta: Meta<typeof TopicPageCards> = {
	title: "Topic/TopicPageCards",
	component: TopicPageCards,
	parameters: { webReference: "apps/web/src/pages/TopicPage.tsx at 375px" },
	args: { topic: STORY_TOPIC_PAGE },
	decorators: [
		(Story) => (
			<TopicPageStoryProvider>
				<ScrollView className="w-full">
					<Story />
				</ScrollView>
			</TopicPageStoryProvider>
		),
	],
}
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

// an inspection Topic's Clipboard, its podcast episodes, its Inspection log with its Binder, and its Inspection Notes
export const InspectionTopic: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, ...INSPECTION_STORY_TOPIC_FIELDS, inspectionLog: [], inspectionLogCount: 0 } },
}
