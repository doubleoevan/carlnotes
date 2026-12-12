// a Topic Post screen's top row: its author's draft with Draft and Publish, an unpublished edit with Edited and
// Publish, and a reader's published Topic Post with Follow for its Topic and Share
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { TopicPostActionBar } from "@carlnotes/core/components/TopicPostActionBar"
import {
	TOPIC_POST_DISCUSSION_STORY,
	TOPIC_POST_READY_DRAFT_STORY,
	TOPIC_POST_SHORT_DRAFT_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "./TopicPostActionBar"

// a public Topic its reader may follow
const fetchStoryTopic = async () =>
	({ status: "visible", topic: toTestTopicResponse({ isTopicOwner: false, visibility: "public" }) }) as const

const meta: Meta<typeof TopicPostActionBar> = {
	title: "TopicPost/TopicPostActionBar",
	component: TopicPostActionBar,
	parameters: { webReference: "apps/web/src/components/topicPost/TopicPostActionBar.stories.tsx at 375px" },
	args: {
		topicPost: TOPIC_POST_READY_DRAFT_STORY,
		onPublished: () => {},
		onShare: () => {},
		onError: () => {},
		fetchTopic: fetchStoryTopic,
		elements: TOPIC_POST_ACTION_BAR_ELEMENTS,
	},
	// each story reads its Topic through a query client of its own
	decorators: [
		(Story) => (
			<QueryClientProvider client={new QueryClient()}>
				<Story />
			</QueryClientProvider>
		),
	],
}

export default meta
type Story = StoryObj<typeof meta>

// the author's draft reads Draft beside the highlighted Publish
export const Draft: Story = {}

// a draft short of what a publish needs keeps Publish disabled
export const IncompleteDraft: Story = { args: { topicPost: TOPIC_POST_SHORT_DRAFT_STORY } }

// the author's unpublished edit reads Edited beside Publish
export const Edited: Story = {
	args: {
		topicPost: { ...TOPIC_POST_DISCUSSION_STORY, isAuthor: true, editedAt: "2026-11-03T16:05:00.000Z" },
	},
}

// a reader's published Topic Post offers its Topic's Follow at the left and Share at the right
export const Published: Story = { args: { topicPost: { ...TOPIC_POST_DISCUSSION_STORY, isAuthor: false } } }
