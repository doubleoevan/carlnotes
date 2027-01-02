// tests for the user search that Manage admins and the transfer dialog share: which users it lists, when it offers an
// address without an account, and what a pick does
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as billingClient from "@carlnotes/client/billingClient"
import type { SearchedUser, UserSearchPage } from "@carlnotes/contracts/admin"
import { EVAN_ADMIN, JO_USER, LAURA_ADMIN } from "@carlnotes/contracts/adminTestFixtures"
import {
	UserSearchMenu,
	type UserSearchMenuElements,
	type UserSearchMenuProps,
} from "@carlnotes/core/components/UserSearchMenu"
import { act, type ComponentProps } from "react"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"

// plain elements that record the props of the menu and of the search input
let menuElementProps: ComponentProps<UserSearchMenuElements["Menu"]>
let searchInputElementProps: ComponentProps<UserSearchMenuElements["SearchInput"]>
const RECORDING_ELEMENTS: UserSearchMenuElements = {
	Menu: (props) => {
		menuElementProps = props
		return props.isOpen ? props.children : null
	},
	SearchInput: (props) => {
		searchInputElementProps = props
		return null
	},
	Rows: ({ children }) => children,
	PersonRow: ({ name, detail, onPress }) => (
		<button type="button" onClick={onPress}>
			{`${name} · ${detail}`}
		</button>
	),
	MoreButton: ({ label, isDisabled, onPress }) => (
		<button type="button" disabled={isDisabled} onClick={onPress}>
			{label}
		</button>
	),
	Loading: () => "Loading",
	Line: ({ text }) => text,
}

// search the three accounts as the api does, and record each search
let sentSearches: Parameters<typeof billingClient.fetchUserSearchPage>[0][]
beforeEach(() => {
	sentSearches = []
	stubUserSearch(async ({ role, searchText = "" }) => ({
		users: [EVAN_ADMIN, LAURA_ADMIN, JO_USER].filter(
			(searchedUser) =>
				(!role || searchedUser.role === role) &&
				`${searchedUser.username} ${searchedUser.email}`.includes(searchText.toLowerCase()),
		),
		userPageCursor: null,
	}))
})

// each test closes its mounted React environment and puts the spies back
const openHarnesses: HookTestHarness<undefined>[] = []
afterEach(async () => {
	for (const harness of openHarnesses.splice(0)) {
		await harness.close()
	}
	mock.restore()
})

test("a transfer finds admins and users, never the person who searches", async () => {
	const { readRowTexts } = await openUserSearch({ onPickEmail: () => {} })
	await waitForHook(() => readRowTexts().length > 0)
	expect(readRowTexts()).toEqual(["laura · laura@example.com", "jo · jo@example.com"])
	expect(sentSearches).toMatchObject([{ role: undefined, searchText: "" }])
})

test("Manage admins searches the users alone and never offers an address", async () => {
	const { readRowTexts, readMenuText } = await openUserSearch({ searchedRole: "user" })
	await waitForHook(() => readRowTexts().length > 0)
	expect(readRowTexts()).toEqual(["jo · jo@example.com"])
	await typeSearchText("team@roastery-labs.example")
	await waitForHook(() => readMenuText() === "No matching user.")
	expect(sentSearches.map(({ role }) => role)).toEqual(["user", "user"])
})

test("a full address is offered only after its search found no account", async () => {
	// the list of the last search still shows while the address is looked up
	const pickedEmails: string[] = []
	const { readRowTexts, readMenuText, pressRow } = await openUserSearch({
		onPickEmail: (pickedEmail) => void pickedEmails.push(pickedEmail),
	})
	await waitForHook(() => readRowTexts().length > 0)
	const { promise: searchPagePromise, resolve: resolveSearchPage } = Promise.withResolvers<UserSearchPage>()
	stubUserSearch(() => searchPagePromise)
	await typeSearchText("Team@Roastery-Labs.example")
	expect(readRowTexts()).toEqual(["laura · laura@example.com", "jo · jo@example.com"])

	// no account has the address, so a row offers the address. a pick closes the list and clears the search
	await act(async () => resolveSearchPage({ users: [], userPageCursor: null }))
	await waitForHook(() => readMenuText() === "team@roastery-labs.example · No account yet")
	await pressRow("team@roastery-labs.example · No account yet")
	expect(pickedEmails).toEqual(["team@roastery-labs.example"])
	expect(menuElementProps.isOpen).toBe(false)
	await act(async () => menuElementProps.onOpenChange(true))
	expect(searchInputElementProps.value).toBe("")
})

test("an address with an account shows the account alone, and a pick returns the account", async () => {
	const pickedUsers: SearchedUser[] = []
	const { readRowTexts, pressRow } = await openUserSearch({
		onPickUser: (pickedUser) => void pickedUsers.push(pickedUser),
		onPickEmail: () => {},
	})
	await typeSearchText("jo@example.com")
	await waitForHook(() => readRowTexts().length === 1)
	await pressRow("jo · jo@example.com")
	expect(pickedUsers).toEqual([JO_USER])
	expect(menuElementProps.isOpen).toBe(false)
})

test("the field shows the placeholder, then the picked person or address", async () => {
	await openUserSearch({})
	expect([menuElementProps.fieldText, menuElementProps.isPersonPicked]).toEqual(["find a person…", false])
	await openUserSearch({ pickedUser: JO_USER })
	expect([menuElementProps.fieldText, menuElementProps.isPersonPicked]).toEqual(["jo · jo@example.com", true])
	await openUserSearch({ pickedEmail: "team@roastery-labs.example" })
	expect([menuElementProps.fieldText, menuElementProps.isPersonPicked]).toEqual(["team@roastery-labs.example", true])
})

test("a second page follows the first, and a failed search says so", async () => {
	stubUserSearch(async ({ userPageCursor }) =>
		userPageCursor
			? { users: [JO_USER], userPageCursor: null }
			: { users: [LAURA_ADMIN], userPageCursor: LAURA_ADMIN.id },
	)
	const { readRowTexts, readMenuText, pressRow } = await openUserSearch({})
	await waitForHook(() => readRowTexts().includes("Show more users"))
	await pressRow("Show more users")
	await waitForHook(() => readRowTexts().includes("jo · jo@example.com"))
	expect(readRowTexts()).toEqual(["laura · laura@example.com", "jo · jo@example.com"])

	// a failed search of another text shows the line that says so
	stubUserSearch(() => Promise.reject(new Error("offline")))
	await typeSearchText("nobody")
	await waitForHook(() => readMenuText().includes("Couldn’t load users."))
})

// stub the api's search and record each query
function stubUserSearch(searchUsers: (searchQuery: (typeof sentSearches)[number]) => Promise<UserSearchPage>): void {
	spyOn(billingClient, "fetchUserSearchPage").mockImplementation((searchQuery) => {
		sentSearches.push(searchQuery)
		return searchUsers(searchQuery)
	})
}

type OpenedUserSearch = {
	readRowTexts: () => string[]
	readMenuText: () => string
	pressRow: (rowText: string) => Promise<void>
}

// mount the search menu for the admin evan and open its list
async function openUserSearch(userSearchMenuProps: Partial<UserSearchMenuProps>): Promise<OpenedUserSearch> {
	for (const harness of openHarnesses.splice(0)) {
		await harness.close()
	}
	const harness = await renderTestHook(
		() => undefined,
		() => (
			<UserSearchMenu
				signedInUserId={EVAN_ADMIN.id}
				label="New owner"
				placeholder="find a person…"
				onPickUser={() => {}}
				{...userSearchMenuProps}
				elements={RECORDING_ELEMENTS}
			/>
		),
	)
	openHarnesses.push(harness)
	await act(async () => menuElementProps.onOpenChange(true))

	// read the rows' texts, read all the text, and press the row with the given text
	const listRowButtons = (): HTMLButtonElement[] => [...harness.container.querySelectorAll("button")]
	return {
		readRowTexts: () => listRowButtons().map((rowButton) => rowButton.textContent ?? ""),
		readMenuText: () => harness.container.textContent ?? "",
		pressRow: (rowText: string) =>
			act(async () =>
				listRowButtons()
					.find((rowButton) => rowButton.textContent === rowText)
					?.click(),
			),
	}
}

// type into the search input
async function typeSearchText(searchText: string): Promise<void> {
	await act(async () => searchInputElementProps.onChange(searchText))
}
