// the Topic Post page: a published Topic Post with and without a summary, a link Topic Post with and without one, its
// author's page whose take never came, and the page at the largest text size
import { TopicPostPage } from "@carlnotes/core/components/TopicPostPage"
import {
	TOPIC_POST_CODE_STORY,
	TOPIC_POST_DISCUSSION_STORY,
	TOPIC_POST_LINK_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import { TOPIC_POST_LABELS } from "@carlnotes/core/lib/topicPosts"
import { toAuthorTakeLabel } from "@carlnotes/core/lib/topicPostTakes"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { useEffect } from "react"
import { expect, fn } from "storybook/test"
import { TOPIC_POST_ACTION_BAR_ELEMENTS } from "@/components/topicPost/TopicPostActionBar"
import { PAGE_CLASS } from "@/lib/styleClasses"
import { TOPIC_POST_PAGE_ELEMENTS } from "./topicPostPageElements"

// the root text size the web is built to hold, twice the default
const LARGEST_TEXT_SIZE = "200%"

const meta = {
	title: "TopicPost/TopicPostPage",
	component: TopicPostPage,
	args: {
		topicPost: TOPIC_POST_DISCUSSION_STORY,
		isSignedIn: false,
		isEditing: false,
		onPublished: fn(),
		onEditDone: fn(),
		onChanged: fn(),
		elements: TOPIC_POST_PAGE_ELEMENTS,
		actionBar: { elements: TOPIC_POST_ACTION_BAR_ELEMENTS, onShare: fn(), onError: fn() },
	},
	decorators: [(Story) => <main className={PAGE_CLASS}>{Story()}</main>],
} satisfies Meta<typeof TopicPostPage>

export default meta
type Story = StoryObj<typeof meta>

// a reader's page: the top row with Share, the title, the byline then the reactions, the details line under them, the
// discussion, and the body
export const Default: Story = {
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("heading", { level: 1, name: /Light roasts, ranked/ })).toBeVisible()

		// the date, the reading time, and the thread's comment count sit on their own line under the byline's row
		const readingTime = canvas.getByText("2 min read ·")
		await expect(canvas.getByText("4 hot takes")).toBeVisible()
		await expect(readingTime.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			canvas.getByRole("link", { name: TOPIC_POST_DISCUSSION_STORY.topicName }).getBoundingClientRect().bottom,
		)
		await expect(canvas.getByText("Coffee Break Discussion")).toBeVisible()

		// the top row holds Share at the right, and the page has no info button
		await expect(canvas.getByRole("button", { name: "Share" })).toBeVisible()
		await expect(canvas.queryByRole("button", { name: "About this post" })).toBeNull()
	},
}

// show Auto, TypeScript and Plain text in one article
export const CodeBlocks: Story = { args: { topicPost: TOPIC_POST_CODE_STORY } }

// a link Topic Post's page: Posted by in the header, the article's card, the discussion, then Carl's Take and the
// author's take in one card
export const LinkTopicPost: Story = {
	args: { topicPost: TOPIC_POST_LINK_STORY },
	play: async ({ canvas }) => {
		await expect(canvas.getByText("Posted by")).toBeVisible()
		await expect(canvas.getByRole("heading", { level: 2, name: TOPIC_POST_LABELS.carlsTake })).toBeVisible()
		await expect(
			canvas.getByRole("heading", { level: 2, name: toAuthorTakeLabel(TOPIC_POST_LINK_STORY.author.username) }),
		).toBeVisible()
		await expect(canvas.getByRole("link", { name: /Why flat burrs suit light roasts/ })).toHaveAttribute(
			"href",
			TOPIC_POST_LINK_STORY.linkUrl,
		)
	},
}

// a link Topic Post whose take never came shows a reader the card and the author's take, with no Carl's Take
export const ReaderLinkTopicPostNoTake: Story = {
	args: { topicPost: { ...TOPIC_POST_LINK_STORY, summary: null, discussion: null } },
	play: async ({ canvas }) => {
		await expect(canvas.queryByRole("heading", { level: 2, name: TOPIC_POST_LABELS.carlsTake })).toBeNull()
		await expect(
			canvas.getByRole("heading", { level: 2, name: toAuthorTakeLabel(TOPIC_POST_LINK_STORY.author.username) }),
		).toBeVisible()
	},
}

// the same Topic Post as its author opens it: Carl's Take says he has no take yet, with Regenerate
export const AuthorLinkTopicPostNoTake: Story = {
	args: { topicPost: { ...TOPIC_POST_LINK_STORY, summary: null, discussion: null, isAuthor: true }, isSignedIn: true },
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("heading", { level: 2, name: TOPIC_POST_LABELS.carlsTake })).toBeVisible()
		await expect(canvas.getByText(TOPIC_POST_LABELS.noTake)).toBeVisible()
		await expect(canvas.getByRole("button", { name: TOPIC_POST_LABELS.regenerateTake })).toBeVisible()
	},
}

// the count the comment thread reports replaces the one the Topic Post came with
export const OneComment: Story = {
	args: {
		topicPost: TOPIC_POST_DISCUSSION_STORY,
		commentCount: 1,
	},
	play: async ({ canvas }) => {
		await expect(canvas.getByText("1 hot take")).toBeVisible()
	},
}

// a Topic Post whose summary is not written yet shows no discussion yet
export const NoSummary: Story = {
	args: { topicPost: { ...TOPIC_POST_DISCUSSION_STORY, summary: null, discussion: null } },
	play: async ({ canvas }) => {
		await expect(canvas.queryByText("Coffee Break Discussion")).toBeNull()
	},
}

// a Topic Post whose image is still to be drawn pulses its empty header frame
export const PendingImage: Story = { args: { topicPost: { ...TOPIC_POST_DISCUSSION_STORY, image: null } } }

// at twice the text size the page still fits its width, with nothing cut off
export const LargestTextSize: Story = {
	decorators: [
		(Story) => {
			// scale every rem on the page for this story alone
			useEffect(() => {
				const rootStyle = document.documentElement.style
				const previousFontSize = rootStyle.fontSize
				rootStyle.fontSize = LARGEST_TEXT_SIZE
				return () => {
					rootStyle.fontSize = previousFontSize
				}
			}, [])
			return Story()
		},
	],
	play: async ({ canvas, canvasElement }) => {
		await expect(canvas.getByRole("heading", { level: 1 })).toBeVisible()
		const page = canvasElement.ownerDocument.documentElement
		await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth)
	},
}
