// the admin console's table of a topic's subscribers, read when the table opens, with each subscriber's account,
// subscription, and the topic's emails to them
import { fetchAdminTopicSubscribers } from "@carlnotes/client/billingClient"
import { toDateLabel } from "@carlnotes/core/lib/labels"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { focusManager } from "@tanstack/react-query"
import { expect, mocked } from "storybook/test"
import { STORY_PEOPLE } from "../../../.storybook/fixtures"
import { TOPIC_SUBSCRIBER_PAGE_FIXTURE } from "../../../.storybook/fixtures/adminUsers"
import { TopicSubscribersTable } from "./TopicSubscribersTable"

const meta = {
	title: "Table/TopicSubscribersTable",
	component: TopicSubscribersTable,
	args: { topicId: "topic-llm-tooling" },
	parameters: { session: "admin" },
	// the subscribers load from the mocked billing client
	beforeEach: () => {
		mocked(fetchAdminTopicSubscribers).mockResolvedValue(TOPIC_SUBSCRIBER_PAGE_FIXTURE)
	},
} satisfies Meta<typeof TopicSubscribersTable>

export default meta
type Story = StoryObj<typeof meta>

// three subscribers, newest first, one with the topic's emails off and one with no recorded login. each row shows
// the topic's emails to its subscriber under Emailed and the last one's date under Last email
export const Default: Story = {
	play: async ({ canvas }) => {
		// the first subscriber's row and the table's column labels
		const [firstSubscriber] = TOPIC_SUBSCRIBER_PAGE_FIXTURE.subscribers
		const firstRow = (await canvas.findByText(firstSubscriber?.username ?? "")).closest("tr")
		const columnLabels = [...canvas.getAllByRole("columnheader")].map((header) => header.textContent)
		const rowCells = [...(firstRow?.querySelectorAll("td") ?? [])].map((cell) => cell.textContent)

		// the row's email count and last email date sit under their columns
		await expect(rowCells[columnLabels.indexOf("Emailed")]).toBe(String(firstSubscriber?.emailCount))
		await expect(rowCells[columnLabels.indexOf("Last email")]).toBe(toDateLabel(firstSubscriber?.lastEmailedAt ?? null))
	},
}

// the first page and the totals are one read, and the window's focus coming back reads neither again
export const ReadOnce: Story = {
	play: async ({ canvas }) => {
		// the table opens with its first page
		await canvas.findByText(STORY_PEOPLE[0]?.username ?? "")

		// the window loses focus and gets it back, and the followers were still read once
		focusManager.setFocused(false)
		focusManager.setFocused(true)
		await new Promise((resolve) => setTimeout(resolve, 100))
		await expect(fetchAdminTopicSubscribers).toHaveBeenCalledTimes(1)
		focusManager.setFocused(undefined)
	},
}

// a sort by username reads its page sorted, and the totals are not read again
export const SortedByFollower: Story = {
	play: async ({ canvas, userEvent }) => {
		// the table opens, and its Follower header sorts it
		await canvas.findByText(STORY_PEOPLE[0]?.username ?? "")
		await userEvent.click(canvas.getByRole("button", { name: "Follower" }))

		// the sorted page is read, and the first page with the totals was read once
		await expect(fetchAdminTopicSubscribers).toHaveBeenLastCalledWith(
			"topic-llm-tooling",
			expect.objectContaining({ sortKey: "subscriber" }),
		)
		const unsortedReads = mocked(fetchAdminTopicSubscribers).mock.calls.filter(([, query]) => !query.sortKey)
		await expect(unsortedReads).toHaveLength(1)
	},
}

// a read that never settles shows the loading mug
export const Loading: Story = {
	beforeEach: () => {
		mocked(fetchAdminTopicSubscribers).mockReturnValue(new Promise(() => {}))
	},
}

// a failed read says so in place
export const LoadFailed: Story = {
	beforeEach: () => {
		mocked(fetchAdminTopicSubscribers).mockRejectedValue(new Error("admin topic subscribers failed: 500"))
	},
}
