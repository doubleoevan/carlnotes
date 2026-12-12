// a Topic Post page's top row: its author's draft with Draft and Publish, an unpublished edit with Edited and Publish,
// and a reader's published Topic Post with Follow for its Topic and Share
import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { TopicPostActionBar } from "@carlnotes/core/components/TopicPostActionBar"
import {
	TOPIC_POST_DISCUSSION_STORY,
	TOPIC_POST_READY_DRAFT_STORY,
	TOPIC_POST_SHORT_DRAFT_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn } from "storybook/test"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "./TopicPostActionBar"

// a public Topic its reader may follow
const fetchStoryTopic = async () =>
	({ status: "visible", topic: toTestTopicResponse({ isTopicOwner: false, visibility: "public" }) }) as const

const meta = {
	title: "TopicPost/TopicPostActionBar",
	component: TopicPostActionBar,
	args: {
		topicPost: TOPIC_POST_READY_DRAFT_STORY,
		onPublished: fn(),
		onShare: fn(),
		onError: fn(),
		fetchTopic: fetchStoryTopic,
		elements: TOPIC_POST_ACTION_BAR_ELEMENTS,
	},
	argTypes: { topicPost: { control: false }, elements: { control: false } },
} satisfies Meta<typeof TopicPostActionBar>

export default meta
type Story = StoryObj<typeof meta>

// the author's draft reads Draft beside the highlighted Publish
export const Draft: Story = {
	play: async ({ canvas }) => {
		await expect(await canvas.findByText("Draft")).toBeVisible()
		await expect(canvas.getByRole("button", { name: "Publish" })).toBeEnabled()
	},
}

// a draft short of what a publish needs keeps Publish disabled
export const IncompleteDraft: Story = {
	args: { topicPost: TOPIC_POST_SHORT_DRAFT_STORY },
	play: async ({ canvas }) => {
		await expect(await canvas.findByRole("button", { name: "Publish" })).toBeDisabled()
	},
}

// the author's unpublished edit reads Edited beside Publish
export const Edited: Story = {
	args: {
		topicPost: { ...TOPIC_POST_DISCUSSION_STORY, isAuthor: true, editedAt: "2026-11-03T16:05:00.000Z" },
	},
	play: async ({ canvas }) => {
		await expect(await canvas.findByText("Edited")).toBeVisible()
		await expect(canvas.getByRole("button", { name: "Publish" })).toBeVisible()
	},
}

// a reader's published Topic Post offers its Topic's Follow at the left and Share at the right
export const Published: Story = {
	args: { topicPost: { ...TOPIC_POST_DISCUSSION_STORY, isAuthor: false } },
	play: async ({ canvas }) => {
		await expect(await canvas.findByRole("button", { name: "Share" })).toBeVisible()
		await expect(canvas.queryByRole("button", { name: "Publish" })).toBeNull()
	},
}
