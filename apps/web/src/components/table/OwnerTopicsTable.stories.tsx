// the topics table on the user's own profile, also opened as a subtable in the admin console: each topic's scans this
// month, subscribers, schedule, emails, and cost
import { fetchAdminTopicSubscribers } from "@carlnotes/client/billingClient"
import { fetchScanNote } from "@carlnotes/client/topicClient"
import {
	TEST_INSPECTION_OWNER_TOPICS,
	TEST_OWN_PROFILE_TOPICS,
	TEST_OWNER_TOPICS,
} from "@carlnotes/contracts/activityTestFixtures"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked } from "storybook/test"
import { TOPIC_SUBSCRIBER_PAGE_FIXTURE } from "../../../.storybook/fixtures/adminUsers"
import { OWNER_TOPIC_FIXTURES, SCAN_NOTE_FIXTURE } from "../../../.storybook/fixtures/topics"
import { toTableBodyDecorator } from "../../../.storybook/tableDecorators"
import { OwnerTopicsTable, TopicsSubtableRow } from "./OwnerTopicsTable"

// how many columns the admin users table has, which a subtable row spans
const ADMIN_USERS_TABLE_COLUMN_COUNT = 14

const meta = {
	title: "Table/OwnerTopicsTable",
	component: OwnerTopicsTable,
	args: { topics: OWNER_TOPIC_FIXTURES, onReloadPage: fn() },
	argTypes: {
		className: { control: "text" },
		onReloadPage: { control: false },
	},
	parameters: { session: "user" },
	// a scan time's popover loads its scan note and source results chart, and the admin console's subscribers subtable
	// loads its subscribers, from the mocked clients
	beforeEach: () => {
		mocked(fetchScanNote).mockResolvedValue(SCAN_NOTE_FIXTURE)
		mocked(fetchAdminTopicSubscribers).mockResolvedValue(TOPIC_SUBSCRIBER_PAGE_FIXTURE)
	},
} satisfies Meta<typeof OwnerTopicsTable>

export default meta
type Story = StoryObj<typeof meta>

// three owned topics with their totals line, one with a podcast episode's play button beside its name
export const Default: Story = {}

// two scan topics, then two inspection topics, whose Schedule shows how often their inspections run
export const WithInspections: Story = {
	args: { topics: [...TEST_OWNER_TOPICS, ...TEST_INSPECTION_OWNER_TOPICS] },
}

// the user's own profile: each row names its team or owner, and a team topic another member owns shows no owner's
// controls
export const OnProfile: Story = { args: { topics: TEST_OWN_PROFILE_TOPICS, profileUserId: "user-carl" } }

// in the admin console, the first topic's subscribers, read only once a click on its subscriber count opens them under
// the row with the count marked open
export const SubscribersOpen: Story = {
	args: { canListSubscribers: true },
	play: async ({ canvas, userEvent }) => {
		// no subscriber is read before the count opens them
		const subscriberCountButton = canvas.getByRole("button", { name: /followers, 12$/ })
		await expect(fetchAdminTopicSubscribers).not.toHaveBeenCalled()

		// the click reads the subscribers, shows them, and marks the count open
		await userEvent.click(subscriberCountButton)
		await canvas.findByText("carlos@example.com")
		await expect(fetchAdminTopicSubscribers).toHaveBeenCalledTimes(1)
		await expect(subscriberCountButton).toHaveAttribute("aria-expanded", "true")
	},
}

// the first topic's scans this month, opened by a click on its cost
export const ScansOpen: Story = {
	play: async ({ canvas, userEvent }) => {
		await userEvent.click(canvas.getByRole("button", { name: "$4.20" }))
	},
}

// the sunken subtable the admin console opens under a user's row, in the admin users table's body at that table's width
export const InAdminSubtable: Story = {
	parameters: { session: "admin" },
	decorators: [toTableBodyDecorator("min-w-3xl [&_tbody_tr:last-child>*]:border-b-0")],
	render: (args) => (
		<TopicsSubtableRow topics={args.topics} colSpan={ADMIN_USERS_TABLE_COLUMN_COUNT} onReloadPage={args.onReloadPage} />
	),
}

// the line an admin subtable shows if the user's topics load empty
export const Empty: Story = { ...InAdminSubtable, args: { topics: [] } }
