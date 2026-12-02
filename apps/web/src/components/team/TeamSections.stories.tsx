import { toTestTeamPage } from "@carlnotes/contracts/teamTestFixtures"
import { TEAM_SECTION_VALUES } from "@carlnotes/core/lib/cardSections"
import { EMPTY_TOPIC_UPDATES_STORY_PAGE, toTopicUpdatesStoryPage } from "@carlnotes/core/lib/topicUpdatesStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { fn } from "storybook/test"
import { Accordion } from "@/components/primitives/accordion"
import { TeamSections } from "./TeamSections"

// the members and topics a member reads, a team with no topics yet, and members the table does not list
const meta = {
	title: "Team/TeamSections",
	component: TeamSections,
	args: { teamPage: toTestTeamPage(), notesSection: null, onChanged: fn() },
	render: (args) => (
		<Accordion type="multiple" defaultValue={[...TEAM_SECTION_VALUES, "members", "topics", "notes"]}>
			<TeamSections {...args} />
		</Accordion>
	),
} satisfies Meta<typeof TeamSections>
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
