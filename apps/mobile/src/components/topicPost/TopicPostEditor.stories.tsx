// the mobile Topic Post editor, with the web stories' names. each story saves into a fake and reads a fake link card,
// so typing never reaches an account
import type { TopicPostEditorProps } from "@carlnotes/core/components/TopicPostEditor"
import {
	TOPIC_POST_LINK_DRAFT_FAILED_PREVIEW_STORY,
	TOPIC_POST_LINK_DRAFT_STORY,
	TOPIC_POST_LINK_PREVIEW_STORY,
	TOPIC_POST_PUBLISHED_LINK_STORY,
	TOPIC_POST_READY_DRAFT_STORY,
	TOPIC_POST_SHORT_DRAFT_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { TopicPostEditor } from "./TopicPostEditor"

// a save the story keeps, at the next version
const saveStoryTopicPostDraft: NonNullable<TopicPostEditorProps["saveTopicPostDraft"]> = async (
	_topicPostId,
	topicPostSavePayload,
) => ({
	status: "saved",
	version: topicPostSavePayload.version + 1,
})

// the card a pasted link loads
const fetchStoryLinkPreview: NonNullable<TopicPostEditorProps["fetchLinkPreview"]> = async () =>
	TOPIC_POST_LINK_PREVIEW_STORY

const meta = {
	title: "TopicPost/TopicPostEditor",
	component: TopicPostEditor,
	parameters: { webReference: "apps/web/src/components/topicPost/TopicPostEditor.stories.tsx at 375px" },
	args: {
		topicPost: TOPIC_POST_SHORT_DRAFT_STORY,
		onDone: () => {},
		saveTopicPostDraft: saveStoryTopicPostDraft,
		fetchLinkPreview: fetchStoryLinkPreview,
	},
	render: (args) => (
		<View style={{ height: 600 }}>
			<TopicPostEditor {...args} />
		</View>
	),
} satisfies Meta<typeof TopicPostEditor>

export default meta
type Story = StoryObj<typeof meta>

// a draft short of the fewest words counts against them, with Done but no Publish
export const ShortDraft: Story = {}

// a draft with a title and enough words shows its count alone
export const ReadyDraft: Story = { args: { topicPost: TOPIC_POST_READY_DRAFT_STORY } }

// a saved link draft keeps its link, so its field has no clear button, and shows the article's card, the note in the
// body's place, and the note's length, with no toolbar
export const LinkDraft: Story = { args: { topicPost: TOPIC_POST_LINK_DRAFT_STORY } }

// a link whose page could not be previewed shows its card as the globe and the domain alone
export const LinkDraftFailedPreview: Story = { args: { topicPost: TOPIC_POST_LINK_DRAFT_FAILED_PREVIEW_STORY } }

// a published link Topic Post keeps its link, so its field has no clear button, and Done leaves the edit
export const PublishedLinkTopicPost: Story = { args: { topicPost: TOPIC_POST_PUBLISHED_LINK_STORY } }
