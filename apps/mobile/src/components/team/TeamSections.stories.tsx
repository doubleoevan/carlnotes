import { toTestTeamPage } from "@carlnotes/contracts/teamTestFixtures"
import { EMPTY_TOPIC_UPDATES_STORY_PAGE, toTopicUpdatesStoryPage } from "@carlnotes/core/lib/topicUpdatesStories"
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
	args: { teamPage: toTestTeamPage({ role: "member", teamTopicUpdates: toTopicUpdatesStoryPage(1) }) },
}
export const PublicTeamUpdates: Story = {
	args: { teamPage: toTestTeamPage({ role: null, isPublic: true, teamTopicUpdates: toTopicUpdatesStoryPage(1) }) },
}
export const EmptyTeamUpdates: Story = {
	args: { teamPage: toTestTeamPage({ isPublic: true, teamTopicUpdates: EMPTY_TOPIC_UPDATES_STORY_PAGE }) },
}
export const NoTopics: Story = { args: { teamPage: toTestTeamPage({ topics: [] }) } }
export const HiddenMembers: Story = { args: { teamPage: toTestTeamPage({ hiddenMemberCount: 4 }) } }
