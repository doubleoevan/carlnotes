import { SKILL_STORY_TOPIC } from "@carlnotes/core/lib/skillTopicStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { SkillTopicSection } from "./SkillTopicSection"

const meta: Meta<typeof SkillTopicSection> = {
	title: "Topic/SkillTopicSection",
	component: SkillTopicSection,
	args: { topic: SKILL_STORY_TOPIC },
	parameters: { webReference: "apps/web/src/components/topic/SkillTopicSection.tsx" },
}
export default meta
type Story = StoryObj<typeof meta>
export const Published: Story = {}
// before the first published entry a Skill has no section
export const Unpublished: Story = { args: { topic: { ...SKILL_STORY_TOPIC, publishedSkill: null } } }
