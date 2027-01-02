import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, screen, userEvent } from "storybook/test"
import { TopicEditorChoiceDialog } from "./TopicEditorChoiceDialog"

// the choice for a new topic with the inspection choice that every user sees on the web, an admin's menu of topic
// kinds, a new topic from a team, and an edit, which offers no inspection
const meta = {
	title: "Topic/TopicEditorChoiceDialog",
	component: TopicEditorChoiceDialog,
	args: { onChooseTopicForm: fn(), onChooseInspection: fn(), onClose: fn() },
} satisfies Meta<typeof TopicEditorChoiceDialog>
export default meta
type Story = StoryObj<typeof meta>
export const NewTopic: Story = {}
export const AdminNewTopic: Story = { args: { onChooseSkill: fn() } }

// the admin's menu while there is no Releases Topic
export const AdminNewTopicWithReleasesTopic: Story = {
	args: { onChooseSkill: fn(), onChooseReleasesTopic: fn() },
	play: async ({ args }) => {
		await userEvent.click(await screen.findByRole("button", { name: /inspection/i }))
		await userEvent.click(await screen.findByRole("button", { name: "Releases" }))
		await expect(args.onChooseReleasesTopic).toHaveBeenCalledOnce()
	},
}

// the same menu while the Releases Topic is being created, so a second press does nothing
export const AdminCreatingReleasesTopic: Story = {
	args: { onChooseSkill: fn(), onChooseReleasesTopic: fn(), isCreatingReleasesTopic: true },
	play: async () => {
		await userEvent.click(await screen.findByRole("button", { name: /inspection/i }))
		await expect(await screen.findByRole("button", { name: "Releases" })).toBeDisabled()
	},
}
export const NewTopicFromTeam: Story = { args: { initialTeam: { teamId: "story-team", name: "Roasters" } } }
export const EditTopic: Story = { args: { topicId: "story-topic" } }
