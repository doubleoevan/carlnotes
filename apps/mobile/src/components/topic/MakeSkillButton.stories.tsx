import type { Meta, StoryObj } from "@storybook/react-native"
import { fn } from "storybook/test"
import { MakeSkillButton } from "./MakeSkillButton"

// an admin's button on a Finding whose package has no Skill. a press asks before it makes the Skill.
// a confirmed press reaches the dev api, which has no Finding of the story's id
const meta = {
	title: "Topic/MakeSkillButton",
	component: MakeSkillButton,
	parameters: { webReference: "apps/web/src/components/topic/MakeSkillButton.stories.tsx" },
	args: { findingId: "release-eslint", findingTitle: "eslint 10.0.0", onOpen: fn() },
} satisfies Meta<typeof MakeSkillButton>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}
