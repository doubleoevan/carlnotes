import { TEST_SUBSCRIPTIONS, TEST_TOPIC_INVITES } from "@carlnotes/contracts/activityTestFixtures"
import { UPDATE_STORY_TRANSFER_NOTICES } from "@carlnotes/core/lib/updateCountStoryFixtures"
import { setTransferNotices } from "@carlnotes/core/stores/transferNoticeStore"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn } from "storybook/test"
import { ActivitySections } from "./ActivitySections"

// the loaded Activity sections, their empty cards for the user, and the plain empty lines an admin reads
const meta = {
	title: "Activity/ActivitySections",
	component: ActivitySections,
	args: {
		activity: { subscriptions: TEST_SUBSCRIPTIONS, invites: TEST_TOPIC_INVITES },
		isOwnView: true,
		onReload: fn(),
	},
	parameters: { session: "user" },
} satisfies Meta<typeof ActivitySections>
export default meta
type Story = StoryObj<typeof meta>
export const Loaded: Story = {}
export const Empty: Story = { args: { activity: { subscriptions: [], invites: [] } } }
export const AdminEmpty: Story = {
	args: { activity: { subscriptions: [], invites: [] }, isOwnView: false },
	parameters: { session: "admin" },
}

// the offers of an inspection wait above both lists, and each links to its own page
export const WithTransferOffers: Story = {
	beforeEach: () => {
		setTransferNotices(UPDATE_STORY_TRANSFER_NOTICES)
		return () => setTransferNotices([])
	},
	play: async ({ canvas }) => {
		await expect(canvas.getByRole("link", { name: /evan offers you the Performance and Security/ })).toHaveAttribute(
			"href",
			"/invite/transfer-open",
		)
	},
}
