import { fetchLeaderTeams } from "@carlnotes/client/teamClient"
import { sendCreateTopic, sendMakeSkill } from "@carlnotes/client/topicClient"
import { STORY_SKILL_WITHOUT_TEAM } from "@carlnotes/core/lib/releasesTopicStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, mocked, screen, userEvent, waitFor, within } from "storybook/test"
import { TopicFeedProvider } from "@/providers/TopicFeedProvider"
import { mockUserTopicFeed } from "../../../.storybook/fixtures/topicFeed"
import { findLoadedDialog, findVisibleByRole } from "../../../.storybook/play"
import { MakeSkillButton } from "./MakeSkillButton"

// an admin's Make a Skill button on a Finding whose package has no Skill, the confirm dialog, and the Skill form that
// opens if a value is missing
const meta = {
	title: "Topic/MakeSkillButton",
	component: MakeSkillButton,
	// the Skill form reads the signed-in user's topic feed for the known tags
	render: (args) => (
		<TopicFeedProvider>
			<MakeSkillButton {...args} />
		</TopicFeedProvider>
	),
	args: { findingId: "release-eslint", findingTitle: "eslint 10.0.0" },
	beforeEach: () => {
		mockUserTopicFeed()
		mocked(fetchLeaderTeams).mockResolvedValue([])
		mocked(sendMakeSkill).mockResolvedValue(STORY_SKILL_WITHOUT_TEAM)
	},
	parameters: { session: "admin" },
} satisfies Meta<typeof MakeSkillButton>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = {}

// the press opens the confirm dialog, and Cancel makes no Skill
export const OpenConfirmDialog: Story = {
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Make a Skill" }))
		const confirmDialog = within(await findLoadedDialog())
		await expect(confirmDialog.getByRole("heading", { name: "Make a Skill from eslint 10.0.0?" })).toBeVisible()
		await userEvent.click(confirmDialog.getByRole("button", { name: "Cancel" }))
		await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
		await expect(sendMakeSkill).not.toHaveBeenCalled()
	},
}

// the button while the Skill is being made
export const MakingSkill: Story = {
	beforeEach: () => {
		mocked(sendMakeSkill).mockReturnValue(new Promise(() => {}))
	},
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Make a Skill" }))
		await userEvent.click(within(await findLoadedDialog()).getByRole("button", { name: "Make a Skill" }))
		await expect(await canvas.findByRole("button", { name: "Making a Skill…" })).toBeDisabled()
	},
}

// the filled-in form opens if the admin leads no Team with Skills of the language. Cancel makes no Skill
export const MissingTeam: Story = {
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: "Make a Skill" }))
		await userEvent.click(within(await findLoadedDialog()).getByRole("button", { name: "Make a Skill" }))
		await expect(await findVisibleByRole("heading", { name: "New skill" })).toBeVisible()
		await expect(screen.getByLabelText(/^Title/)).toHaveValue(STORY_SKILL_WITHOUT_TEAM.skillDraft.name)

		// close the form without a save
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }))
		await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
		await expect(sendCreateTopic).not.toHaveBeenCalled()
	},
}
