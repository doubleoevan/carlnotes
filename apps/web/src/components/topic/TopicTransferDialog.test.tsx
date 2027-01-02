// tests for the transfer dialog that web and mobile share: what the sender picks and sends, what an open offer shows,
// and what a refused or failed request leaves unchanged
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as topicTransferClient from "@carlnotes/client/topicTransferClient"
import type { TopicTransferResponse } from "@carlnotes/contracts/topicTransfers"
import { TopicTransferDialog, type TopicTransferDialogElements } from "@carlnotes/core/components/TopicTransferDialog"
import type { UserSearchMenuProps } from "@carlnotes/core/components/UserSearchMenu"
import { type TopicTransferState, useTopicTransfer } from "@carlnotes/core/hooks/useTopicTransfer"
import {
	OFFERABLE_STORY_TRANSFER,
	OFFERED_STORY_TRANSFER,
	PARTLY_OFFERED_STORY_TRANSFER,
	TRANSFER_STORY_RECIPIENT,
	TRANSFER_STORY_RECIPIENT_EMAIL,
	TRANSFER_STORY_TOPIC_ID,
	UNFINISHED_INSPECTION_STORY_TRANSFER,
} from "@carlnotes/core/lib/topicTransferStories"
import { act } from "react"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// plain elements. the props of the user search are recorded, and a switch is a button that says whether the Inspection
// is picked
let userSearchMenuProps: UserSearchMenuProps | null
const PLAIN_ELEMENTS: TopicTransferDialogElements = {
	Frame: ({ title, description, children }) => (
		<div>
			<h2>{title}</h2>
			<h3>{description}</h3>
			{children}
		</div>
	),
	Line: ({ tone, text }) => <p className={tone}>{text}</p>,
	Lines: ({ children }) => children,
	Actions: ({ children }) => children,
	Button: ({ label, isDisabled, onPress }) => (
		<button type="button" disabled={isDisabled} onClick={onPress}>
			{label}
		</button>
	),
	UserSearchMenu: (props) => {
		userSearchMenuProps = props
		return null
	},
	Field: ({ children }) => children,
	InspectionSwitch: ({ label, detail, isPicked, isDisabled, onToggle }) => (
		<button type="button" aria-pressed={isPicked} disabled={isDisabled} onClick={onToggle}>
			{label}
			{detail && <small>{detail}</small>}
		</button>
	),
	Loading: () => <p>Loading</p>,
}

// each test closes its mounted React environment and puts the spies back
let harness: HookTestHarness<TopicTransferState> | null = null
beforeEach(() => {
	userSearchMenuProps = null
	spyOn(console, "error").mockImplementation(() => {})
})
afterEach(async () => {
	await harness?.close()
	harness = null
	mock.restore()
})

test("all Inspections of the repository are picked, and an offer needs a recipient", async () => {
	const { readPickedInspections, isButtonDisabled, readElementTexts } =
		await openTransferDialog(OFFERABLE_STORY_TRANSFER)
	expect(readElementTexts("h2")).toEqual(["Transfer inspection"])
	expect(readElementTexts("h3")).toEqual(["roastery-labs/bean-market"])
	expect(readPickedInspections()).toEqual(["Performance", "Code Quality", "Tech Stack", "Security"])
	expect(readElementTexts("small")).toEqual(["The new owner will see its findings."])
	expect(isButtonDisabled("Send offer")).toBe(true)

	// the search finds people of every role, and never the sender
	expect(userSearchMenuProps).toMatchObject({ signedInUserId: "admin-1", label: "New owner" })
	expect(userSearchMenuProps?.searchedRole).toBeUndefined()
})

test("an offer to a user sends the picked Inspections and shows the open offer", async () => {
	const sendOfferSpy = spyOn(topicTransferClient, "sendTransferOffer").mockResolvedValue(OFFERED_STORY_TRANSFER)
	const { pressButton, readPickedInspections, readElementTexts } = await openTransferDialog(OFFERABLE_STORY_TRANSFER)
	await act(async () => userSearchMenuProps?.onPickUser(TRANSFER_STORY_RECIPIENT))
	expect(userSearchMenuProps?.pickedUser).toEqual(TRANSFER_STORY_RECIPIENT)

	// leaving out Security also removes the lines about Security
	expect(readElementTexts("p").join(" ")).toContain("You and the followers can no longer open Security.")
	await pressButton("Security")
	expect(readPickedInspections()).toEqual(["Performance", "Code Quality", "Tech Stack"])
	expect(readElementTexts("p").join(" ")).not.toContain("Security")
	await pressButton("Send offer")
	expect(sendOfferSpy.mock.calls).toEqual([
		[
			TRANSFER_STORY_TOPIC_ID,
			{
				topicIds: ["topic-performance", "topic-quality", "topic-upgrades"],
				recipient: { userId: TRANSFER_STORY_RECIPIENT.id },
			},
		],
	])

	// the same dialog now names the recipient, with no form
	await waitForHook(() => readElementTexts("button").includes("Withdraw"))
	expect(readElementTexts("p")).toContain("Offered to jo.")
	expect(readElementTexts("button")).toEqual(["Withdraw"])
})

test("a read that started before the offer was sent doesn't put the old state back", async () => {
	spyOn(topicTransferClient, "sendTransferOffer").mockResolvedValue(OFFERED_STORY_TRANSFER)
	const { pressButton, readElementTexts } = await openTransferDialog(OFFERABLE_STORY_TRANSFER)
	await act(async () => userSearchMenuProps?.onPickUser(TRANSFER_STORY_RECIPIENT))

	// the second read ends after the offer is sent, with the state from before the offer
	const secondRead = Promise.withResolvers<TopicTransferResponse>()
	spyOn(topicTransferClient, "fetchTopicTransfer").mockReturnValue(secondRead.promise)
	await act(async () => harness?.read().reloadTopicTransfer())
	await pressButton("Send offer")
	await waitForHook(() => readElementTexts("button").includes("Withdraw"))
	await act(async () => {
		secondRead.resolve(OFFERABLE_STORY_TRANSFER)
		await Bun.sleep(10)
	})
	expect(readElementTexts("button")).toEqual(["Withdraw"])
})

test("an offer to an address without an account sends the address, and an offer needs an Inspection", async () => {
	const sendOfferSpy = spyOn(topicTransferClient, "sendTransferOffer").mockResolvedValue(OFFERED_STORY_TRANSFER)
	const { pressButton, isButtonDisabled } = await openTransferDialog(UNFINISHED_INSPECTION_STORY_TRANSFER)
	await act(async () => userSearchMenuProps?.onPickEmail?.(TRANSFER_STORY_RECIPIENT_EMAIL))
	expect(userSearchMenuProps?.pickedEmail).toBe(TRANSFER_STORY_RECIPIENT_EMAIL)
	await pressButton("Code Quality")
	expect(isButtonDisabled("Send offer")).toBe(true)
	await pressButton("Code Quality")
	await pressButton("Send offer")
	expect(sendOfferSpy.mock.calls[0]?.[1]).toEqual({
		topicIds: ["topic-quality"],
		recipient: { email: TRANSFER_STORY_RECIPIENT_EMAIL },
	})
})

test("a failed email keeps what was picked and says that nothing was offered", async () => {
	spyOn(topicTransferClient, "sendTransferOffer").mockResolvedValue({ refusal: "emailFailed" })
	const { pressButton, readElementTexts, readPickedInspections, isButtonDisabled } =
		await openTransferDialog(OFFERABLE_STORY_TRANSFER)
	await act(async () => userSearchMenuProps?.onPickUser(TRANSFER_STORY_RECIPIENT))
	await pressButton("Tech Stack")
	await pressButton("Send offer")
	await waitForHook(() => readElementTexts(".error").length === 1)
	expect(readElementTexts(".error")).toEqual(["The email didn't go out, so nothing was offered. Try again."])
	expect(readPickedInspections()).toEqual(["Performance", "Code Quality", "Security"])
	expect(userSearchMenuProps?.pickedUser).toEqual(TRANSFER_STORY_RECIPIENT)
	expect(isButtonDisabled("Send offer")).toBe(false)

	// picking another recipient removes the old refusal
	await act(async () => userSearchMenuProps?.onPickEmail?.(TRANSFER_STORY_RECIPIENT_EMAIL))
	expect(readElementTexts(".error")).toEqual([])
})

test("a request that never arrives says so and keeps what was picked", async () => {
	spyOn(topicTransferClient, "sendTransferOffer").mockRejectedValue(new Error("offline"))
	const { pressButton, readElementTexts } = await openTransferDialog(OFFERABLE_STORY_TRANSFER)
	await act(async () => userSearchMenuProps?.onPickUser(TRANSFER_STORY_RECIPIENT))
	await pressButton("Send offer")
	await waitForHook(() => readElementTexts(".error").length === 1)
	expect(readElementTexts(".error")).toEqual(["That didn't reach Carl. Try again."])
	expect(userSearchMenuProps?.pickedUser).toEqual(TRANSFER_STORY_RECIPIENT)
})

test("an open offer of another Inspection can be withdrawn beside the form", async () => {
	const withdrawOfferSpy = spyOn(topicTransferClient, "sendWithdrawTransferOffer").mockResolvedValue(
		OFFERABLE_STORY_TRANSFER,
	)
	const { pressButton, readElementTexts, readPickedInspections } =
		await openTransferDialog(PARTLY_OFFERED_STORY_TRANSFER)
	expect(readElementTexts("p").slice(0, 2)).toEqual([`Offered to ${TRANSFER_STORY_RECIPIENT_EMAIL}.`, "Tech Stack"])
	expect(readPickedInspections()).toEqual(["Performance", "Code Quality", "Security"])

	// the withdrawn Inspection can be offered again
	await pressButton("Withdraw")
	await waitForHook(() => readPickedInspections().length === 4)
	expect(withdrawOfferSpy.mock.calls).toEqual([["topic-upgrades"]])
	expect(readElementTexts("button")).not.toContain("Withdraw")
})

test("an Inspection without a finished report says what it waits for", async () => {
	const { readElementTexts, readPickedInspections } = await openTransferDialog(UNFINISHED_INSPECTION_STORY_TRANSFER)
	expect(readElementTexts("p")[0]).toBe("This inspection needs a finished report before you can offer it.")
	expect(readPickedInspections()).toEqual(["Code Quality"])
})

test("a failed load can be tried again", async () => {
	const { pressButton, readElementTexts, readPickedInspections } = await openTransferDialog(null)
	expect(readElementTexts(".error")).toEqual(["Carl couldn't load this. Try again."])
	spyOn(topicTransferClient, "fetchTopicTransfer").mockResolvedValue(OFFERABLE_STORY_TRANSFER)
	await pressButton("Try again")
	await waitForHook(() => readPickedInspections().length === 4)
})

type OpenedTransferDialog = {
	readElementTexts: (elementSelector: string) => (string | null)[]
	readPickedInspections: () => (string | null | undefined)[]
	isButtonDisabled: (buttonLabel: string) => boolean | undefined
	pressButton: (buttonLabel: string) => Promise<void>
}

// open the modal from the Performance Inspection with the state that the api returns, or with a failed load
async function openTransferDialog(topicTransfer: TopicTransferResponse | null): Promise<OpenedTransferDialog> {
	const fetchTopicTransferSpy = spyOn(topicTransferClient, "fetchTopicTransfer")
	if (topicTransfer) {
		fetchTopicTransferSpy.mockResolvedValue(topicTransfer)
	} else {
		fetchTopicTransferSpy.mockRejectedValue(new Error("offline"))
	}
	const dialogHarness = await renderTestHook(
		() => useTopicTransfer(TRANSFER_STORY_TOPIC_ID),
		(topicTransferState) => (
			<TopicTransferDialog
				topicId={TRANSFER_STORY_TOPIC_ID}
				signedInUserId="admin-1"
				topicTransferState={topicTransferState}
				onClose={() => {}}
				elements={PLAIN_ELEMENTS}
			/>
		),
	)
	harness = dialogHarness
	const { container, read: readTransferState } = dialogHarness
	await waitForHook(() => readTransferState().topicTransfer !== undefined || readTransferState().isLoadFailed)

	// the texts of the matching elements, the picked Inspections, and a press on a button by its first words
	const findButton = (buttonLabel: string): HTMLButtonElement | undefined =>
		[...container.querySelectorAll("button")].find((dialogButton) => dialogButton.textContent?.startsWith(buttonLabel))
	return {
		readElementTexts: (elementSelector: string) =>
			[...container.querySelectorAll(elementSelector)].map((matchingElement) => matchingElement.textContent),
		readPickedInspections: () =>
			[...container.querySelectorAll('button[aria-pressed="true"]')].map(
				(pickedSwitch) => pickedSwitch.firstChild?.textContent,
			),
		isButtonDisabled: (buttonLabel: string) => findButton(buttonLabel)?.disabled,
		pressButton: (buttonLabel: string) => act(async () => findButton(buttonLabel)?.click()),
	}
}
