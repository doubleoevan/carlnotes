// a link Topic Post's Visitors line for its author, with its Link Clicks, and for any other reader, from the counts its
// page read saved, with no read while the story is not an active route
import type { Meta, StoryObj } from "@storybook/react-native"
import { ViewerCountLine } from "./ViewerCountLine"

// the same lines as the web's common-viewercountline stories
const meta = {
	title: "Common/ViewerCountLine",
	component: ViewerCountLine,
	parameters: { webReference: "common-viewercountline--link-topic-post-author, --link-topic-post-reader" },
	args: {
		viewerCountPage: { kind: "topicPost", id: "post-1", isPublic: true },
		savedViewerCount: 42,
		isActiveRoute: false,
	},
} satisfies Meta<typeof ViewerCountLine>
export default meta
type Story = StoryObj<typeof meta>

// the author's line, with the Link Clicks after the Visitors
export const LinkTopicPostAuthor: Story = { args: { extraCount: { label: "Link clicks", count: 7 } } }

// any other reader's line, with the Visitors alone
export const LinkTopicPostReader: Story = {}
