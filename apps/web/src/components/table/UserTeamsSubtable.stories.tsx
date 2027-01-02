import { fetchAdminUserTeams } from "@carlnotes/client/adminClient"
import type { TeamSummariesPage } from "@carlnotes/contracts/teams"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { useState } from "react"
import { expect, fn, mocked } from "storybook/test"
import { PLUS_USER_ROW } from "../../../.storybook/fixtures/adminUsers"
import { PLUS_USER_TEAM_FIXTURES, STORY_TEAMS } from "../../../.storybook/fixtures/teams"
import { UserTeamsSubtable } from "./UserTeamsSubtable"

const meta = {
	title: "Table/UserTeamsSubtable",
	component: UserTeamsSubtable,
	parameters: { session: "admin" },
	args: { userId: PLUS_USER_ROW.id, page: { teams: PLUS_USER_TEAM_FIXTURES, nextCursor: null }, setPage: fn() },
} satisfies Meta<typeof UserTeamsSubtable>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const NextPage: Story = {
	beforeEach: () => {
		mocked(fetchAdminUserTeams).mockResolvedValue({
			teams: PLUS_USER_TEAM_FIXTURES.map((team) => ({ ...team, ...STORY_TEAMS.designGuild })),
			nextCursor: null,
		})
	},
	render: function TeamPages({ userId, page }) {
		const [teamPage, setTeamPage] = useState<TeamSummariesPage>({ ...page, nextCursor: "next" })
		return <UserTeamsSubtable userId={userId} page={teamPage} setPage={setTeamPage} />
	},
	play: async ({ canvas }) => {
		await expect(await canvas.findByText(STORY_TEAMS.designGuild.name)).toBeVisible()
		await expect(canvas.getByText(STORY_TEAMS.readingGroup.name)).toBeVisible()
	},
}
