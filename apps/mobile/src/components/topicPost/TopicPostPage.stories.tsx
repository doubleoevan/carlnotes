// the mobile Topic Post page, with the web stories' names. the page grows with the system text size, which the
// device's own setting sets to its largest
import { TopicPostPage } from "@carlnotes/core/components/TopicPostPage"
import {
	TOPIC_POST_CODE_STORY,
	TOPIC_POST_DISCUSSION_STORY,
	TOPIC_POST_LINK_STORY,
} from "@carlnotes/core/lib/topicPostStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { ScrollView } from "react-native"
import { TOPIC_POST_PAGE_ELEMENTS } from "./topicPostPageElements"

const meta = {
	title: "TopicPost/TopicPostPage",
	component: TopicPostPage,
	parameters: { webReference: "apps/web/src/components/topicPost/TopicPostPage.stories.tsx at 375px" },
	args: {
		topicPost: TOPIC_POST_DISCUSSION_STORY,
		isSignedIn: false,
		isEditing: false,
		onPublished: () => {},
		onEditDone: () => {},
		onChanged: () => {},
		elements: TOPIC_POST_PAGE_ELEMENTS,
	},
	render: (args) => (
		<ScrollView contentContainerClassName="px-4 pb-8">
			<TopicPostPage {...args} />
		</ScrollView>
	),
} satisfies Meta<typeof TopicPostPage>

export default meta
type Story = StoryObj<typeof meta>

// a reader's page: the title, the byline then the reactions, the details line under them, the discussion, and the
// body
export const Default: Story = {}

// show Auto, TypeScript and Plain text in one article
export const CodeBlocks: Story = { args: { topicPost: TOPIC_POST_CODE_STORY } }

// a link Topic Post's page: Posted by in the header with the date on the details line under the reactions, the
// article's card, the discussion, then Carl's Take and the author's take
export const LinkTopicPost: Story = { args: { topicPost: TOPIC_POST_LINK_STORY } }

// a link Topic Post with no summary and no discussion shows a reader the article's card and the author's take alone
export const ReaderLinkTopicPostNoTake: Story = {
	args: { topicPost: { ...TOPIC_POST_LINK_STORY, summary: null, discussion: null } },
}

// the same Topic Post as its author opens it: Carl's Take says he has no take yet, with Regenerate
export const AuthorLinkTopicPostNoTake: Story = {
	args: { topicPost: { ...TOPIC_POST_LINK_STORY, summary: null, discussion: null, isAuthor: true }, isSignedIn: true },
}

// the count the comment thread reports replaces the one the Topic Post came with
export const OneComment: Story = {
	args: {
		topicPost: TOPIC_POST_DISCUSSION_STORY,
		commentCount: 1,
	},
}

// a Topic Post whose summary is not written yet, with no discussion yet
export const NoSummary: Story = {
	args: { topicPost: { ...TOPIC_POST_DISCUSSION_STORY, summary: null, discussion: null } },
}

// a Topic Post whose image is still to be drawn pulses its empty header frame
export const PendingImage: Story = { args: { topicPost: { ...TOPIC_POST_DISCUSSION_STORY, image: null } } }
