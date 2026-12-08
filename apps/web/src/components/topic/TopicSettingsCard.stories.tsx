import { toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { TopicPersonalSourcesSectionStory } from "@carlnotes/core/components/TopicPersonalSourcesSectionStory"
import { INSPECTION_STORY_TOPIC_FIELDS } from "@carlnotes/core/lib/inspectionTopicPageStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, within } from "storybook/test"
import { PERSONAL_SOURCES_ELEMENTS } from "./personalSourcesElements"
import { TopicSettingsCard } from "./TopicSettingsCard"

// use the same section fixtures as Topic info inside the real Artisanal Blend card
const meta = {
	title: "Topic/TopicSettingsCard",
	component: TopicSettingsCard,
	parameters: { webReference: "apps/web/src/components/topic/TopicSettingsCard.stories.tsx at 375px" },
	args: { topic: toTestTopicResponse() },
} satisfies Meta<typeof TopicSettingsCard>
export default meta
type Story = StoryObj<typeof meta>
export const Default: Story = { render: () => <SettingsStory isClosed /> }
export const Collapsed: Story = { render: () => <SettingsStory isClosed /> }
export const WithItems: Story = { render: () => <SettingsStory /> }
export const EntryExpanded: Story = { render: () => <SettingsStory isExpanded /> }
export const Empty: Story = { render: () => <SettingsStory isEmpty /> }

export const Paginated: Story = { render: () => <SettingsStory isPaged /> }

// an inspection Topic's Clipboard card: the Schedule its inspection kind sets, its two of five workspaces,
// its visibility, and this month's cost, with no team or follower counts
export const InspectionTopic: Story = {
	args: { topic: toTestTopicResponse(INSPECTION_STORY_TOPIC_FIELDS) },
	play: async ({ canvasElement }) => {
		// the kind's Schedule shows in place of the Frequency
		const canvas = within(canvasElement)
		await expect(canvas.getByText("Monthly on the first Monday at 9:00 AM UTC")).toBeVisible()
		await expect(canvas.queryByText("Frequency")).toBeNull()
		// the Clipboard title, the picked workspaces, and no counts
		await expect(canvas.getByText("Clipboard")).toBeVisible()
		await expect(canvas.getByText("Cost this month")).toBeVisible()
		await expect(canvas.getByText("Visibility")).toBeVisible()
		await expect(canvas.getByText("Workspaces · 2 of 5")).toBeVisible()
		await expect(canvas.getByText("apps/checkout-api")).toBeVisible()
		await expect(canvas.queryByText(/follower/)).toBeNull()
	},
}
function SettingsStory({
	isExpanded = false,
	isEmpty = false,
	isClosed = false,
	isPaged = false,
}: {
	isExpanded?: boolean
	isEmpty?: boolean
	isClosed?: boolean
	isPaged?: boolean
}) {
	return (
		<TopicSettingsCard
			topic={toTestTopicResponse()}
			personalSources={
				<TopicPersonalSourcesSectionStory
					className="border-b border-dashed border-separator-strong"
					elements={PERSONAL_SOURCES_ELEMENTS}
					isEntryExpanded={isExpanded}
					initialOpen={!isClosed}
					variant={isEmpty ? "empty" : isPaged ? "paged" : "ready"}
				/>
			}
		/>
	)
}
