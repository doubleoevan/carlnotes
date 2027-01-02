import { RELEASES_STORY_TOPIC } from "@carlnotes/core/lib/releasesTopicStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { TopicSources } from "./TopicSources"

// default and custom sources retain the web's labels and source marks
const meta = {
	title: "Topic/TopicSources",
	component: TopicSources,
	parameters: { webReference: "apps/web/src/components/topic/TopicInfo.tsx#TopicSourcesSection" },
	args: { topic: { sources: [] } },
} satisfies Meta<typeof TopicSources>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
export const Processing: Story = {
	args: {
		topic: {
			sources: [
				{
					id: "rss",
					sourceKind: "rss",
					summary: "Coffee news",
					value: "https://example.com/feed",
					status: "pending",
					error: null,
				},
			],
		},
	},
}

// the Releases Topic reads the package registries alone, so no default Source shows
export const ReleasesTopic: Story = { args: { topic: RELEASES_STORY_TOPIC } }
