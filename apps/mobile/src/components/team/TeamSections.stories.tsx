import { toTestTeamPage } from "@carlnotes/contracts/teamTestFixtures"
import { EMPTY_NEWS_STORY, toNewsStoryPage } from "@carlnotes/core/lib/newsStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { TeamSections } from "./TeamSections"

// the members and topics a member reads, a team with no topics yet, and members the table does not list, as on the web
const meta: Meta<typeof TeamSections> = {
	title: "Team/TeamSections",
	component: TeamSections,
	parameters: { webReference: "apps/web/src/components/team/TeamSections.tsx at 375px" },
	args: { teamPage: toTestTeamPage(), notesSection: null, onReload: () => undefined },
}
export default meta
type Story = StoryObj<typeof meta>
export const Member: Story = {
	args: { teamPage: toTestTeamPage({ role: "member", teamTopicUpdates: toNewsStoryPage(1) }) },
}
export const PublicTeamUpdates: Story = {
	args: { teamPage: toTestTeamPage({ role: null, isPublic: true, teamTopicUpdates: toNewsStoryPage(1) }) },
}
export const EmptyTeamUpdates: Story = {
	args: { teamPage: toTestTeamPage({ isPublic: true, teamTopicUpdates: EMPTY_NEWS_STORY }) },
}
export const NoTopics: Story = { args: { teamPage: toTestTeamPage({ topics: [] }) } }
export const HiddenMembers: Story = { args: { teamPage: toTestTeamPage({ hiddenMemberCount: 4 }) } }
