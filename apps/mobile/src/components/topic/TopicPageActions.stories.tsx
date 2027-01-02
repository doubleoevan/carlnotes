import {
	INSPECTION_STORY_RUNNING_REPOSITORY,
	INSPECTION_STORY_TOPIC_FIELDS,
} from "@carlnotes/core/lib/inspectionTopicPageStories"
import { RELEASES_STORY_TOPIC } from "@carlnotes/core/lib/releasesTopicStories"
import { SKILL_STORY_TOPIC } from "@carlnotes/core/lib/skillTopicStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { TopicActionBar } from "./TopicPageActions"
import { STORY_TOPIC_PAGE } from "./topicPageStories"

// owner and reader actions use the shared web permission layout
const meta = {
	title: "Topic/TopicPageActions",
	component: TopicActionBar,
	args: { topic: STORY_TOPIC_PAGE, onRefresh: () => undefined, onScanned: async () => undefined },
	parameters: { webReference: "apps/web/src/components/topic/TopicActions.tsx at 375px" },
} satisfies Meta<typeof TopicActionBar>
export default meta
type Story = StoryObj<typeof meta>
export const Owner: Story = {}
// Use the blocked state so a tap can only explain the quota.
export const SkillUpdate: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, ...SKILL_STORY_TOPIC, name: "Zod", manualScansRemaining: 0 } },
}
// the Releases Topic has the Update button of a Skill, with a rocket as the button's icon
export const ReleasesTopicUpdate: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, ...RELEASES_STORY_TOPIC } },
}
export const Inspecting: Story = {
	args: {
		topic: {
			...STORY_TOPIC_PAGE,
			...INSPECTION_STORY_TOPIC_FIELDS,
			inspectionRepository: INSPECTION_STORY_RUNNING_REPOSITORY,
			canStartInspection: false,
		},
	},
}
export const Reader: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, isTopicOwner: false, manualScansRemaining: null } },
}

// an inspection Topic's owner, with Inspect in Brew's place, whose Delete confirm counts its findings and inspections
export const InspectionTopicOwner: Story = {
	args: { topic: { ...STORY_TOPIC_PAGE, ...INSPECTION_STORY_TOPIC_FIELDS, canStartInspection: true } },
}
