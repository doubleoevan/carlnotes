// the takeover page of an offer as each person who opens its link sees it, on a desktop and on a phone
import { authClient } from "@carlnotes/client/authClient"
import { startGithubInstallation } from "@carlnotes/client/inspectionClient"
import {
	fetchTransferEstimates,
	fetchTransferPage,
	sendAcceptTransferOffer,
	sendDeclineTransferOffer,
} from "@carlnotes/client/topicTransferClient"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, mocked, screen, userEvent, waitFor } from "storybook/test"
import { toStoryEmail } from "../../.storybook/fixtures"
import {
	FULL_READ_TRANSFER_ESTIMATES,
	INCREMENTAL_READ_TRANSFER_ESTIMATES,
	OFFERED_TOPICS,
	RECIPIENT_TRANSFER_PAGE,
	STORY_OFFER_TOKEN,
	toEndedTransferPage,
	toNonRecipientTransferPage,
	toPrivateRepositoryTransferPage,
} from "../../.storybook/fixtures/transferPages"
import { toOwnFrameDocs } from "../../.storybook/parameters"
import { findLoadedDialog, findVisibleByRole, findVisibleByText } from "../../.storybook/play"
import { DESKTOP_VIEWPORT_GLOBALS, PHONE_VIEWPORT_GLOBALS } from "../../.storybook/viewports"
import { TopicTransferPage } from "./TopicTransferPage"

// the recipient's page, whose next inspections read only what changed
const meta = {
	title: "Pages/TopicTransferPage",
	component: TopicTransferPage,
	args: { offerToken: STORY_OFFER_TOKEN },
	argTypes: { offerToken: { table: { disable: true } } },
	globals: DESKTOP_VIEWPORT_GLOBALS,
	parameters: { session: "user", docs: toOwnFrameDocs(900) },
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(RECIPIENT_TRANSFER_PAGE)
		mocked(fetchTransferEstimates).mockResolvedValue(INCREMENTAL_READ_TRANSFER_ESTIMATES)
		mocked(sendAcceptTransferOffer).mockResolvedValue({ topics: OFFERED_TOPICS })
		mocked(sendDeclineTransferOffer).mockResolvedValue(null)
	},
} satisfies Meta<typeof TopicTransferPage>
export default meta
type Story = StoryObj<typeof meta>

// a visitor: the report cards with how many issues wait, and one button that leads through sign-up
export const Visitor: Story = {
	parameters: { session: "visitor" },
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toNonRecipientTransferPage("visitor"))
	},
	play: async () => {
		await findVisibleByRole("heading", { name: /The first full inspection of .* is already done/ })
		await findVisibleByText("Sign in to see it")
		await expect(screen.getByRole("link", { name: "Take it over" })).toHaveAttribute(
			"href",
			`/signup?cta=inspection-transfer&next=%2Finvite%2F${STORY_OFFER_TOKEN}`,
		)
		await expect(screen.queryByText("Orders load once per row")).not.toBeInTheDocument()
		await expect(fetchTransferEstimates).not.toHaveBeenCalled()
	},
}
export const VisitorOnPhone: Story = { ...Visitor, globals: PHONE_VIEWPORT_GLOBALS }

// somebody else's account: no takeover button, and a button that logs out
export const OtherUser: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toNonRecipientTransferPage("otherUser"))
	},
	play: async () => {
		await findVisibleByText("Only the person it was offered to can see it")
		await expect(screen.queryByText("Take it over")).not.toBeInTheDocument()
		await expect(screen.getByRole("button", { name: "Log out" })).toBeVisible()
	},
}
export const OtherUserOnPhone: Story = { ...OtherUser, globals: PHONE_VIEWPORT_GLOBALS }

// the sender, with a link to each Inspection that they still own
export const Sender: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue({ ...toNonRecipientTransferPage("sender"), ownTopics: OFFERED_TOPICS })
	},
	play: async () => {
		await findVisibleByText("You offer it until October 28, 2026.")
		await expect(screen.getByRole("link", { name: "Security" })).toHaveAttribute(
			"href",
			expect.stringContaining("/topics/topic-security/"),
		)
	},
}

// an account that has yet to verify the offered address. the verification link goes out again and opens this page
export const UnverifiedUser: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toNonRecipientTransferPage("unverifiedUser"))
	},
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: "Send the link again" }))
		await expect(authClient().sendVerificationEmail).toHaveBeenCalledWith({
			email: toStoryEmail("vienna"),
			callbackURL: `/invite/${STORY_OFFER_TOKEN}`,
		})
		await findVisibleByText(/The link is on its way/)
	},
}
export const UnverifiedUserOnPhone: Story = { ...UnverifiedUser, globals: PHONE_VIEWPORT_GLOBALS }

// the recipient: every report card with its first issues, what comes next, and the two answers
export const Recipient: Story = {
	play: async () => {
		await findVisibleByText("Orders load once per row")
		await expect((await screen.findAllByText("Estimate: between $4 and $9")).length).toBe(4)
		await findVisibleByText("The next inspection needs an Enterprise plan.")
		await findVisibleByText(/can no longer open Security/)
		await expect(screen.getByRole("button", { name: "Take it over" })).toBeEnabled()
	},
}
export const RecipientOnPhone: Story = { ...Recipient, globals: PHONE_VIEWPORT_GLOBALS }

// next inspections that read everything, each with its reason, and one without an estimate
export const FullRead: Story = {
	beforeEach: () => {
		mocked(fetchTransferEstimates).mockResolvedValue(FULL_READ_TRANSFER_ESTIMATES)
	},
	play: async () => {
		await findVisibleByText(/The last full read was at least 90 days ago/)
		await findVisibleByText(/The rules for this inspection changed/)
		await findVisibleByText(/isn't available right now/)
		await findVisibleByText("Your plan can run the next inspection.")
	},
}
export const FullReadOnPhone: Story = { ...FullRead, globals: PHONE_VIEWPORT_GLOBALS }

// the costs are still being worked out
export const EstimatesLoading: Story = {
	beforeEach: () => {
		mocked(fetchTransferEstimates).mockReturnValue(new Promise(() => {}))
	},
	play: async () => {
		await expect((await screen.findAllByText("Estimating the next inspection…")).length).toBe(4)
		await expect(screen.getByRole("button", { name: "Take it over" })).toBeEnabled()
	},
}

// a private repository that the recipient has yet to open with GitHub. the page doesn't name the repository
export const PrivateRepository: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toPrivateRepositoryTransferPage("recipient"))
		mocked(startGithubInstallation).mockRejectedValue(new Error("offline"))
	},
	play: async () => {
		await findVisibleByRole("heading", { name: "evan offers you the inspection of a private repository" })
		await expect(screen.queryByText("roastery-labs/bean-market")).not.toBeInTheDocument()
		await userEvent.click(screen.getByRole("button", { name: "Connect GitHub" }))
		await expect(await screen.findByRole("alert")).toHaveTextContent("GitHub didn't open. Try again.")
	},
}
export const PrivateRepositoryOnPhone: Story = { ...PrivateRepository, globals: PHONE_VIEWPORT_GLOBALS }

// a private repository's offer as a visitor sees it
export const PrivateRepositoryForVisitor: Story = {
	parameters: { session: "visitor" },
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toPrivateRepositoryTransferPage("visitor"))
	},
	play: async () => {
		await expect(await findVisibleByRole("link", { name: "Take it over" })).toBeVisible()
	},
}

// an offer that its sender withdrew
export const EndedOffer: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toEndedTransferPage("withdrawn"))
	},
	play: async () => {
		await findVisibleByRole("heading", { name: "evan withdrew this offer." })
		await expect(screen.queryByRole("button")).not.toBeInTheDocument()
	},
}
export const EndedOfferOnPhone: Story = { ...EndedOffer, globals: PHONE_VIEWPORT_GLOBALS }

// the sender reads that the recipient turned the offer down
export const DeclinedOfferForSender: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(
			toEndedTransferPage("declined", { pageReader: "sender", ownTopics: OFFERED_TOPICS }),
		)
	},
	play: async () => {
		await findVisibleByRole("heading", { name: "This offer was turned down." })
		await findVisibleByText("You can offer it again.")
	},
}

// an offer whose time is over
export const ExpiredOffer: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(toEndedTransferPage("expired"))
	},
	play: async () => {
		await findVisibleByRole("heading", { name: "This offer ended on October 28, 2026." })
	},
}

// the recipient already inspects this repository the same way, so nothing moved
export const AlreadyInspectedRepository: Story = {
	beforeEach: () => {
		mocked(sendAcceptTransferOffer).mockResolvedValue({
			refusal: "alreadyInspected",
			existingTopic: OFFERED_TOPICS[0],
		})
	},
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: "Take it over" }))
		await expect(await screen.findByRole("alert")).toHaveTextContent("You already have one of these inspections.")
		await expect(screen.getByRole("link", { name: "Open yours" })).toHaveAttribute(
			"href",
			expect.stringContaining("/topics/topic-performance/"),
		)
	},
}
export const AlreadyInspectedRepositoryOnPhone: Story = {
	...AlreadyInspectedRepository,
	globals: PHONE_VIEWPORT_GLOBALS,
}

// one press takes everything over, and the page leads to the Inspections
export const AcceptedOffer: Story = {
	play: async () => {
		const acceptButton = await findVisibleByRole("button", { name: "Take it over" })
		mocked(fetchTransferPage).mockResolvedValue(toEndedTransferPage("accepted", { ownTopics: OFFERED_TOPICS }))
		await userEvent.click(acceptButton)
		await findVisibleByRole("heading", { name: "These inspections are yours now." })
		await expect(sendAcceptTransferOffer).toHaveBeenCalledTimes(1)
		await expect(screen.getByRole("link", { name: "Tech Stack" })).toBeVisible()
	},
}

// the page asks once more before a decline, because a decline ends the offer
export const DeclinedOffer: Story = {
	play: async () => {
		await userEvent.click(await findVisibleByRole("button", { name: "No thanks" }))
		await findLoadedDialog()
		await expect(sendDeclineTransferOffer).not.toHaveBeenCalled()
		mocked(fetchTransferPage).mockResolvedValue(toEndedTransferPage("declined"))
		await userEvent.click(await findVisibleByRole("button", { name: "Turn it down" }))
		await waitFor(() => expect(sendDeclineTransferOffer).toHaveBeenCalledWith(STORY_OFFER_TOKEN))
		await findVisibleByRole("heading", { name: "You turned this offer down." })
	},
}

// GitHub doesn't respond, so the page names nothing and reads again on request
export const GithubUnavailable: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue({
			...toPrivateRepositoryTransferPage("recipient"),
			repositoryAccess: "unavailable",
		})
	},
	play: async () => {
		const tryAgainButton = await findVisibleByRole("button", { name: "Try again" })
		mocked(fetchTransferPage).mockResolvedValue(RECIPIENT_TRANSFER_PAGE)
		await userEvent.click(tryAgainButton)
		await findVisibleByText("Orders load once per row")
	},
}

// a link without an offer
export const UnknownOffer: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockResolvedValue(null)
	},
	play: async () => {
		await findVisibleByRole("heading", { name: "Carl doesn't know that offer." })
	},
}

// the offer didn't load
export const LoadFailed: Story = {
	beforeEach: () => {
		mocked(fetchTransferPage).mockRejectedValue(new Error("offline"))
	},
	play: async () => {
		await expect(await findVisibleByRole("button", { name: "Try again" })).toBeEnabled()
	},
}
