import { RELEASES_STORY_TOPIC } from "@carlnotes/core/lib/releasesTopicStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { TopicExplainerLink } from "./TopicExplainerLink"

// the explainer link right under the name of a Skill, the Releases Topic or an Inspection
const meta = {
	title: "Topic/TopicExplainerLink",
	component: TopicExplainerLink,
	parameters: { webReference: "apps/web/src/components/topic/TopicExplainerLink.stories.tsx" },
	args: { topic: RELEASES_STORY_TOPIC },
} satisfies Meta<typeof TopicExplainerLink>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
