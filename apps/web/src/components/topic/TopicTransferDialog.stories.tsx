// the dialog that offers an admin's Inspections to one person: the user search, the Inspections, and an open offer
import { fetchTopicTransfer, sendTransferOffer, sendWithdrawTransferOffer } from "@carlnotes/client/topicTransferClient"
import {
	OFFERABLE_STORY_TRANSFER,
	OFFERED_STORY_TRANSFER,
	PARTLY_OFFERED_STORY_TRANSFER,
	TRANSFER_STORY_RECIPIENT_EMAIL,
	TRANSFER_STORY_TOPIC_ID,
	UNFINISHED_INSPECTION_STORY_TRANSFER,
	UNVERIFIED_EMAIL_STORY_TRANSFER,
} from "@carlnotes/core/lib/topicTransferStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, userEvent, waitFor } from "storybook/test"
import { mockUserSearch } from "../../../.storybook/fixtures/adminUsers"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { findVisibleByRole, findVisibleByText } from "../../../.storybook/play"
import { PHONE_VIEWPORT_GLOBALS } from "../../../.storybook/viewports"
import { TopicTransferDialog } from "./TopicTransferDialog"

// every request gets its response at once. the search finds the story's users
const meta = {
	title: "Topic/TopicTransferDialog",
	component: TopicTransferDialog,
	args: { topicId: TRANSFER_STORY_TOPIC_ID, onClose: fn() },
	argTypes: { topicId: { table: { disable: true } }, onClose: { control: false } },
	parameters: { session: "admin", docs: toOwnFrameDocs(640) },
	beforeEach: () => {
		mockUserSearch()
		mocked(fetchTopicTransfer).mockResolvedValue(OFFERABLE_STORY_TRANSFER)
		mocked(sendTransferOffer).mockResolvedValue(OFFERED_STORY_TRANSFER)
		mocked(sendWithdrawTransferOffer).mockResolvedValue(OFFERABLE_STORY_TRANSFER)
	},
} satisfies Meta<typeof TopicTransferDialog>
export default meta
type Story = StoryObj<typeof meta>

// all four Inspections are picked, and Send offer is disabled until a recipient is picked
export const NobodyPicked: Story = {
	play: async () => {
		await expect(await findVisibleByRole("button", { name: "Send offer" })).toBeDisabled()
		await expect(screen.getByRole("switch", { name: "Security" })).toBeChecked()
	},
}

// the modal on a phone
export const NobodyPickedOnPhone: Story = { ...NobodyPicked, globals: PHONE_VIEWPORT_GLOBALS }

// the open search has the focus, and finds a user by username
export const PersonFound: Story = {
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: /New owner/ }))
		await waitFor(() => expect(screen.getByRole("textbox", { name: "Filter the users" })).toHaveFocus())
		await userEvent.keyboard("car")
		await waitFor(() => expect(screen.queryByRole("button", { name: /vienna/ })).not.toBeInTheDocument())
		await findVisibleByRole("button", { name: /carlos/ })
	},
}

// the searched email address has no account, and the list offers the address
export const EmailAddressWithoutAccount: Story = {
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: /New owner/ }))
		await userEvent.type(
			await findVisibleByRole("textbox", { name: "Filter the users" }),
			TRANSFER_STORY_RECIPIENT_EMAIL,
		)
		await findVisibleByText(/No account yet/)
	},
}

// the address is picked, and the offer can go out
export const EmailAddressPicked: Story = {
	play: async (context) => {
		await EmailAddressWithoutAccount.play?.(context)
		await userEvent.click(await findVisibleByRole("button", { name: /No account yet/ }))
		await expect(await findVisibleByRole("button", { name: "Send offer" })).toBeEnabled()
	},
}

// an offer without Security goes to a person with an account
export const SendingAnOffer: Story = {
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: /New owner/ }))
		await userEvent.click(await findVisibleByRole("button", { name: /carlos/ }))
		await userEvent.click(await findVisibleByRole("switch", { name: "Security" }))
		await userEvent.click(await findVisibleByRole("button", { name: "Send offer" }))
		await expect(sendTransferOffer).toHaveBeenCalledWith(TRANSFER_STORY_TOPIC_ID, {
			topicIds: ["topic-performance", "topic-quality", "topic-upgrades"],
			recipient: { userId: "user-carlos" },
		})
		await findVisibleByRole("button", { name: "Withdraw" })
	},
}

// the open offer with its recipient, its end date and the Withdraw button
export const OpenOffer: Story = {
	beforeEach: () => {
		mocked(fetchTopicTransfer).mockResolvedValue(OFFERED_STORY_TRANSFER)
	},
}

// Withdraw brings the form back
export const WithdrawingAnOffer: Story = {
	...OpenOffer,
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: "Withdraw" }))
		await findVisibleByRole("button", { name: "Send offer" })
		await expect(sendWithdrawTransferOffer).toHaveBeenCalledWith("topic-performance")
	},
}

// the recipient hasn't verified the email address of their account yet
export const OfferToUnverifiedUser: Story = {
	beforeEach: () => {
		mocked(fetchTopicTransfer).mockResolvedValue(UNVERIFIED_EMAIL_STORY_TRANSFER)
	},
}

// Tech Stack is offered already, and the other three can still be offered
export const PartlyOfferedInspections: Story = {
	beforeEach: () => {
		mocked(fetchTopicTransfer).mockResolvedValue(PARTLY_OFFERED_STORY_TRANSFER)
	},
}

// the email couldn't be sent, so nothing was offered and every pick stays
export const FailedEmail: Story = {
	beforeEach: () => {
		mocked(sendTransferOffer).mockResolvedValue({ refusal: "emailFailed" })
	},
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: /New owner/ }))
		await userEvent.click(await findVisibleByRole("button", { name: /carlos/ }))
		await userEvent.click(await findVisibleByRole("button", { name: "Send offer" }))
		await findVisibleByText("The email didn't go out, so nothing was offered. Try again.")
		await expect(screen.getByRole("button", { name: /New owner: carlos/ })).toBeVisible()
	},
}

// the opened Inspection has no finished report yet
export const UnfinishedInspection: Story = {
	beforeEach: () => {
		mocked(fetchTopicTransfer).mockResolvedValue(UNFINISHED_INSPECTION_STORY_TRANSFER)
	},
}

// the modal couldn't load
export const LoadFailed: Story = {
	beforeEach: () => {
		mocked(fetchTopicTransfer).mockRejectedValue(new Error("the story's load fails"))
	},
}
