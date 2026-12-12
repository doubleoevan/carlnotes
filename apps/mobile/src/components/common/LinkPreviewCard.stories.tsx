// the mobile link preview card, with the web stories' names: an article, a text-only page, a page with no title, and
// its loading note
import { CHAT_STORY_ARTICLE_PREVIEW } from "@carlnotes/core/lib/chatStoryFixtures"
import type { Meta, StoryObj } from "@storybook/react-native"
import { View } from "react-native"
import { LinkPreviewCard, LinkPreviewLoading } from "./LinkPreviewCard"

const meta: Meta<typeof LinkPreviewCard> = {
	title: "Common/LinkPreviewCard",
	component: LinkPreviewCard,
	parameters: { surface: "card", webReference: "apps/web/src/components/common/LinkPreviewCard.stories.tsx at 375px" },
	args: { linkPreview: CHAT_STORY_ARTICLE_PREVIEW },
	decorators: [
		(Story) => (
			<View className="p-4">
				<Story />
			</View>
		),
	],
}

export default meta
type Story = StoryObj<typeof meta>

// an article with its image over the text
export const Article: Story = {}

// a page with no stored image or favicon, which shows the globe beside its host
export const TextOnly: Story = {
	args: { linkPreview: { ...CHAT_STORY_ARTICLE_PREVIEW, imagePath: null, faviconPath: null } },
}

// a page that the preview read nothing from, which shows its host alone
export const DomainOnly: Story = {
	args: {
		linkPreview: { ...CHAT_STORY_ARTICLE_PREVIEW, title: null, description: null, imagePath: null, faviconPath: null },
	},
}

// the loading note while the card is still fetching
export const Loading: Story = { render: () => <LinkPreviewLoading /> }
