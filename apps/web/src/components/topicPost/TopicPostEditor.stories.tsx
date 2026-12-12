// the Topic Post editor as its author opens a draft: new with both forms, short of the fewest words, ready to publish,
// after a save that lost to a newer version, a link draft with its card or with a failed preview, and a published link
// Topic Post
import { fetchTopicPost, fetchTopicPostLinkPreview, saveTopicPost } from "@carlnotes/client/topicPostClient"
import {
	TOPIC_POST_LINK_DRAFT_FAILED_PREVIEW_STORY,
	TOPIC_POST_LINK_DRAFT_STORY,
	TOPIC_POST_LINK_PREVIEW_STORY,
	TOPIC_POST_NEW_DRAFT_STORY,
	TOPIC_POST_PUBLISHED_LINK_STORY,
	TOPIC_POST_READY_DRAFT_STORY,
	TOPIC_POST_SHORT_DRAFT_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, userEvent, waitFor, within } from "storybook/test"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { TopicPostEditor } from "./TopicPostEditor"

const meta = {
	title: "TopicPost/TopicPostEditor",
	component: TopicPostEditor,
	args: { topicPost: TOPIC_POST_SHORT_DRAFT_STORY, onDone: fn() },
	argTypes: { topicPost: { control: false } },
	// a save the api keeps, the Topic Post read back on a reload, and the card of a pasted link
	beforeEach: () => {
		mocked(saveTopicPost).mockResolvedValue({ status: "saved", version: 4 })
		mocked(fetchTopicPost).mockResolvedValue(TOPIC_POST_SHORT_DRAFT_STORY)
		mocked(fetchTopicPostLinkPreview).mockResolvedValue(TOPIC_POST_LINK_PREVIEW_STORY)
	},
	parameters: { layout: "padded", docs: toOwnFrameDocs(720) },
} satisfies Meta<typeof TopicPostEditor>

export default meta
type Story = StoryObj<typeof meta>

// a new draft shows the link form, then or, then the written form, until its first save keeps one
export const NewDraft: Story = {
	args: { topicPost: TOPIC_POST_NEW_DRAFT_STORY },
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("heading", { name: "Share a post" })).toBeVisible()
		await expect(canvas.getByText("or")).toBeVisible()
		await expect(canvas.getByRole("heading", { name: "Write your own" })).toBeVisible()
	},
}

// a draft short of the fewest words counts against them, and has Done but no Publish
export const ShortDraft: Story = {
	play: async ({ canvas }) => {
		await expect(await canvas.findByText("120 of 300 words")).toBeVisible()
		await expect(canvas.getByRole("button", { name: "Done" })).toBeVisible()
		await expect(canvas.queryByRole("button", { name: "Publish" })).toBeNull()
	},
}

// a draft with a title and enough words shows its count alone, and its Done saves and closes the editor
export const ReadyDraft: Story = {
	args: { topicPost: TOPIC_POST_READY_DRAFT_STORY },
	play: async ({ args, canvas, userEvent }) => {
		await expect(await canvas.findByText("320 words")).toBeVisible()
		await userEvent.click(canvas.getByRole("button", { name: "Done" }))
		await waitFor(() => expect(args.onDone).toHaveBeenCalled())
	},
}

// a save that lost to a newer version from the author's other tab is sent again at that version, with no notice
export const NewerVersion: Story = {
	args: { topicPost: TOPIC_POST_READY_DRAFT_STORY },
	beforeEach: () => {
		mocked(saveTopicPost)
			.mockResolvedValueOnce({ status: "conflict", version: 5 })
			.mockResolvedValue({ status: "saved", version: 6 })
	},
	play: async ({ canvasElement }) => {
		// type into the editor once it has mounted
		const editorElement = await waitFor(() => {
			const element = canvasElement.querySelector(".ProseMirror")
			expect(element).not.toBeNull()
			return element as HTMLElement
		})
		await userEvent.click(editorElement)
		await userEvent.keyboard(" and more")

		// the second save goes out at the newer version, and the editor shows no alert
		await waitFor(
			() =>
				expect(mocked(saveTopicPost)).toHaveBeenLastCalledWith(
					expect.anything(),
					expect.objectContaining({ version: 5 }),
				),
			{ timeout: 4000 },
		)
		await expect(within(canvasElement).queryByRole("alert")).toBeNull()
	},
}

// a saved link draft keeps its link, so its field has no clear button, and shows the article's card, the note in the
// body's place, and the note's length, with no toolbar
export const LinkDraft: Story = {
	args: { topicPost: TOPIC_POST_LINK_DRAFT_STORY },
	play: async ({ canvas }) => {
		await expect(await canvas.findByText("59 of 500 characters")).toBeVisible()
		await expect(canvas.queryByRole("button", { name: "Clear link" })).toBeNull()
		await expect(canvas.getByRole("link", { name: /Why flat burrs suit light roasts/ })).toBeVisible()
	},
}

// a link whose page could not be previewed shows its card as the globe and the domain alone
export const LinkDraftFailedPreview: Story = {
	args: { topicPost: TOPIC_POST_LINK_DRAFT_FAILED_PREVIEW_STORY },
	play: async ({ canvas }) => {
		await expect(await canvas.findByRole("link", { name: "example.com" })).toBeVisible()
	},
}

// a published link Topic Post keeps its link, so its field has no clear button, and Done leaves the edit
export const PublishedLinkTopicPost: Story = {
	args: { topicPost: TOPIC_POST_PUBLISHED_LINK_STORY },
	play: async ({ canvas }) => {
		await expect(await canvas.findByRole("button", { name: "Done" })).toBeEnabled()
		await expect(canvas.queryByRole("button", { name: "Clear link" })).toBeNull()
	},
}
