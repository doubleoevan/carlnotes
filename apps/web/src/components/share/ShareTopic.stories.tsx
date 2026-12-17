// the share dialog: a topic's own, the same dialog with a public topic's post shared in the topic's place, an invite
// topic's post for the topic's owner, whose invite link names the post, a private topic's disabled widget option, and the
// topic widget's copy dialog on Auto, Dark, and the Prompt
import { sendCreateTopicInvite } from "@carlnotes/client/topicClient"
import { TopicWidgetDialog, type TopicWidgetDialogElements } from "@carlnotes/core/components/TopicWidgetDialog"
import { TOPIC_POST_DISCUSSION_STORY } from "@carlnotes/core/lib/topicPostStories"
import { toTopicPostShare } from "@carlnotes/core/lib/topicPosts"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, within } from "storybook/test"
import { findVisibleByRole, findVisibleByText } from "../../../.storybook/play"
import { ShareTopic } from "./ShareTopic"
import { TOPIC_WIDGET_DIALOG_ELEMENTS, TOPIC_WIDGET_PREVIEW_CLASS } from "./TopicWidgetShareDialog"

// the share option that opens the topic widget's copy dialog
const ADD_TOPIC_WIDGET = "Add Widget"

// the story post's topic, as its owner shares it, and the post that is shared in its place
const { topic: STORY_TOPIC, topicPost: STORY_TOPIC_POST } = toTopicPostShare(TOPIC_POST_DISCUSSION_STORY)

// the dialog's elements with the live widget's frame on the widget's own story, because Storybook serves no widget route
const STORY_TOPIC_WIDGET_DIALOG_ELEMENTS: TopicWidgetDialogElements = {
	...TOPIC_WIDGET_DIALOG_ELEMENTS,
	Preview: ({ path, title }) => (
		<iframe
			src={`/iframe.html?id=pages-topicwidgetpage--wide&viewMode=story${path.endsWith("theme=dark") ? "&globals=theme:dark" : ""}`}
			title={title}
			className={TOPIC_WIDGET_PREVIEW_CLASS}
		/>
	),
}

const meta = {
	title: "Share/ShareTopic",
	component: ShareTopic,
	args: { topic: STORY_TOPIC, isDialog: true, onClose: fn() },
	// the invite option creates the story's link, so no story reaches the api
	beforeEach: () => {
		mocked(sendCreateTopicInvite).mockResolvedValue({
			id: "invite-1",
			email: null,
			token: "story-token",
			maxUses: 25,
			usedCount: 0,
			expiresAt: null,
		})
	},
} satisfies Meta<typeof ShareTopic>

export default meta
type Story = StoryObj<typeof meta>

// a public topic's own dialog posts the topic's page, and offers its rss feed
export const Topic: Story = {
	play: async () => {
		// wait for the heading and the separately loaded share options
		await findVisibleByRole("heading", { name: "Share topic" })
		await findVisibleByRole("button", { name: "Copy RSS" })
		await expect(await findVisibleByRole("button", { name: ADD_TOPIC_WIDGET })).not.toHaveAttribute("aria-disabled")
	},
}

// a public topic's post: the same options post the post's page under its title, with no rss feed and no report
export const TopicPost: Story = {
	args: { topicPost: STORY_TOPIC_POST },
	play: async ({ canvasElement }) => {
		const dialog = within(canvasElement.ownerDocument.body)
		await findVisibleByRole("heading", { name: "Share post" })

		// the platform link names the post's path and title, and the topic's own options are absent
		const blueskyLink = await findVisibleByRole("link", { name: "Bluesky" })
		await expect(blueskyLink.getAttribute("href")).toContain(encodeURIComponent(STORY_TOPIC_POST.path))
		await expect(blueskyLink.getAttribute("href")).toContain(encodeURIComponent(STORY_TOPIC_POST.title))
		await expect(dialog.queryByRole("button", { name: "Copy RSS" })).toBeNull()
		await expect(dialog.queryByRole("button", { name: /Report/ })).toBeNull()
		await expect(dialog.queryByRole("button", { name: ADD_TOPIC_WIDGET })).toBeNull()
	},
}

// an invite topic's post, as the topic's owner: posting is disabled, and the invite link names the post
export const InviteTopicPost: Story = {
	args: { topic: { ...STORY_TOPIC, visibility: "invite", isTopicOwner: true }, topicPost: STORY_TOPIC_POST },
	play: async ({ canvasElement }) => {
		const dialog = within(canvasElement.ownerDocument.body)
		await findVisibleByRole("heading", { name: "Share post" })
		const inviteButton = await findVisibleByRole("button", { name: /invite link/ })
		await expect(dialog.queryByRole("link", { name: "Bluesky" })).toBeNull()

		// the invite option creates the topic's link for this post
		inviteButton.click()
		await expect(mocked(sendCreateTopicInvite)).toHaveBeenCalledWith(STORY_TOPIC.id, "share-sheet", STORY_TOPIC_POST.id)
	},
}

// a private topic, shared by someone who does not own it: the Add Widget option is disabled like the posting options
export const PrivateInspection: Story = {
	args: {
		topic: {
			...STORY_TOPIC,
			visibility: "private",
			isTopicOwner: true,
			inspectionKind: "performance",
			inspectionRepository: { isPrivateRepository: true },
		},
	},
	play: async () => {
		const widgetOption = await findVisibleByRole("button", { name: ADD_TOPIC_WIDGET })
		await expect(widgetOption).toHaveAttribute("aria-disabled", "true")
	},
}
export const PrivateTopic: Story = {
	args: { topic: { ...STORY_TOPIC, visibility: "private", isTopicOwner: false } },
	play: async () => {
		const topicWidgetOption = await findVisibleByRole("button", { name: ADD_TOPIC_WIDGET })
		await expect(topicWidgetOption).toHaveAttribute("aria-disabled", "true")
	},
}

// the Add Widget option opens the widget's copy dialog on Auto and HTML in the share dialog's place
export const TopicWidget: Story = {
	play: async ({ args }) => {
		;(await findVisibleByRole("button", { name: ADD_TOPIC_WIDGET })).click()
		await findVisibleByRole("heading", { name: "Topic Widget" })
		await expect(await findVisibleByRole("tab", { name: "Auto" })).toHaveAttribute("aria-selected", "true")
		await expect(await findVisibleByRole("tab", { name: "HTML" })).toHaveAttribute("aria-selected", "true")
		await expect(args.onClose).not.toHaveBeenCalled()
	},
}

export const InspectionWidget: Story = {
	args: { topic: { ...STORY_TOPIC, inspectionKind: "performance" } },
	play: async () => {
		;(await findVisibleByRole("button", { name: ADD_TOPIC_WIDGET })).click()
		await findVisibleByRole("heading", { name: "Inspection Widget" })
	},
}

// the widget's copy dialog on Dark, with the HTML that forces it
export const TopicWidgetDark: Story = {
	render: () => (
		<TopicWidgetDialog
			topic={STORY_TOPIC}
			initialTheme="Dark"
			elements={STORY_TOPIC_WIDGET_DIALOG_ELEMENTS}
			onClose={fn()}
		/>
	),
	play: async () => {
		await findVisibleByText(/\?theme=dark/)
	},
}

// the widget's copy dialog on the Prompt, which includes the HTML for a coding agent
export const TopicWidgetPrompt: Story = {
	render: () => (
		<TopicWidgetDialog
			topic={STORY_TOPIC}
			initialFormat="Prompt"
			elements={STORY_TOPIC_WIDGET_DIALOG_ELEMENTS}
			onClose={fn()}
		/>
	),
	play: async () => {
		await findVisibleByText(/Change nothing else\./)
	},
}
