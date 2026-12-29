import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { fn } from "storybook/test"
import { TopicEditorChoiceDialog } from "./TopicEditorChoiceDialog"

// the choice for a new topic with the inspection choice every user sees on the web, a new topic from a team, and an
// edit, which never offers it
const meta = {
	title: "Topic/TopicEditorChoiceDialog",
	component: TopicEditorChoiceDialog,
	args: { onChooseTopicForm: fn(), onChooseInspection: fn(), onClose: fn() },
} satisfies Meta<typeof TopicEditorChoiceDialog>
export default meta
type Story = StoryObj<typeof meta>
export const NewTopic: Story = {}
export const AdminNewTopic: Story = { args: { onChooseSkill: fn() } }
export const NewTopicFromTeam: Story = { args: { initialTeam: { teamId: "story-team", name: "Roasters" } } }
export const EditTopic: Story = { args: { topicId: "story-topic" } }
