// Manage admins lists the signed-in admin first, removes another admin, and adds a user from the search
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as billingClient from "@carlnotes/client/billingClient"
import { EVAN_ADMIN, JO_USER, LAURA_ADMIN } from "@carlnotes/contracts/adminTestFixtures"
import type { UserSearchMenuProps } from "@carlnotes/core/components/UserSearchMenu"
import { act, type ReactElement, type ReactNode } from "react"
import * as userAvatar from "@/components/branding/UserAvatar"
import * as iconButton from "@/components/common/IconButton"
import * as userSearchMenu from "@/components/common/UserSearchMenu"
import * as dialogPrimitives from "@/components/primitives/dialog"
import { type HookTestHarness, renderTestHook, waitForHook } from "@/lib/hookTestHarness"
import * as userRoleChange from "@/lib/userRoleChange"
import { ManageAdminsModal } from "./ManageAdminsModal"

// draw the dialog in place, record the search menu's props, and draw no avatars. a portal and a popover need a real
// browser, and an avatar needs a session
let userSearchMenuProps: UserSearchMenuProps
let harness: HookTestHarness<undefined> | null = null
beforeEach(() => {
	const drawInPlace = ({ children }: { children?: ReactNode }): ReactElement => <div>{children}</div>
	for (const dialogPrimitive of ["Dialog", "DialogContent", "DialogTitle", "DialogDescription"] as const) {
		spyOn(dialogPrimitives, dialogPrimitive).mockImplementation(drawInPlace)
	}
	spyOn(userAvatar, "UserAvatar").mockImplementation(() => <i />)
	spyOn(iconButton, "IconButton").mockImplementation(({ ariaLabel, onClick }) => (
		<button type="button" aria-label={ariaLabel} onClick={onClick} />
	))
	spyOn(userSearchMenu, "UserSearchMenu").mockImplementation((props) => {
		userSearchMenuProps = props
		return <div />
	})
	spyOn(userRoleChange, "changeUserRole").mockResolvedValue(true)
})
afterEach(async () => {
	await harness?.close()
	harness = null
	mock.restore()
})

test("the signed-in admin comes first and has no remove button", async () => {
	const { readAdminRowTexts, readRemoveButtonLabels, listSentSearches } = await openManageAdmins()
	expect(readAdminRowTexts()).toEqual(["evan · evan@example.com", "laura · laura@example.com"])
	expect(readRemoveButtonLabels()).toEqual(["Remove laura as admin"])
	expect(listSentSearches()).toMatchObject([{ role: "admin", searchText: "" }])
})

test("removing an admin saves the role, reloads the list and updates the page", async () => {
	const { pressButton, listSentSearches, roleChanges } = await openManageAdmins()
	await pressButton("Remove laura as admin")
	expect(userRoleChange.changeUserRole).toHaveBeenCalledWith({
		userId: LAURA_ADMIN.id,
		username: "laura",
		role: "user",
	})
	await waitForHook(() => listSentSearches().length === 2)
	expect(roleChanges).toEqual([{ id: LAURA_ADMIN.id, role: "user" }])
})

test("the search finds users alone, offers no address, and a pick makes the user an admin", async () => {
	const { listSentSearches, roleChanges } = await openManageAdmins()
	expect(userSearchMenuProps).toMatchObject({
		signedInUserId: EVAN_ADMIN.id,
		searchedRole: "user",
		label: "Add an admin",
		placeholder: "add by email…",
	})
	expect(userSearchMenuProps.onPickEmail).toBeUndefined()
	await act(async () => userSearchMenuProps.onPickUser(JO_USER))
	expect(userRoleChange.changeUserRole).toHaveBeenCalledWith({ userId: JO_USER.id, username: "jo", role: "admin" })
	await waitForHook(() => listSentSearches().length === 2)
	expect(roleChanges).toEqual([{ id: JO_USER.id, role: "admin" }])
})

test("a role that wasn't saved changes nothing on the page", async () => {
	spyOn(userRoleChange, "changeUserRole").mockResolvedValue(false)
	const { pressButton, listSentSearches, roleChanges } = await openManageAdmins()
	await pressButton("Remove laura as admin")
	expect([listSentSearches().length, roleChanges]).toEqual([1, []])
})

type OpenedManageAdmins = {
	roleChanges: unknown[]
	listSentSearches: () => unknown[]
	readAdminRowTexts: () => (string | null)[]
	readRemoveButtonLabels: () => (string | null)[]
	pressButton: (buttonLabel: string) => Promise<void>
}

// open the modal for the admin evan, with both admins loaded
async function openManageAdmins(): Promise<OpenedManageAdmins> {
	const fetchUserSearchPageSpy = spyOn(billingClient, "fetchUserSearchPage").mockResolvedValue({
		users: [LAURA_ADMIN, EVAN_ADMIN],
		userPageCursor: null,
	})
	const roleChanges: unknown[] = []
	const modalHarness = await renderTestHook(
		() => undefined,
		() => (
			<ManageAdminsModal
				signedInUserId={EVAN_ADMIN.id}
				onClose={() => {}}
				onChanged={(roleChange) => void roleChanges.push(roleChange)}
			/>
		),
	)
	harness = modalHarness
	await waitForHook(() => modalHarness.container.querySelector("li") !== null)

	// the admins' rows, the remove buttons, the sent searches, and a press on a button by its label
	const { container } = modalHarness
	const listRemoveButtons = (): HTMLButtonElement[] => [
		...container.querySelectorAll<HTMLButtonElement>("button[aria-label]"),
	]
	return {
		roleChanges,
		listSentSearches: () => fetchUserSearchPageSpy.mock.calls.map(([searchQuery]) => searchQuery),
		readAdminRowTexts: () =>
			[...container.querySelectorAll("li > span:last-of-type")].map((adminRow) => adminRow.textContent),
		readRemoveButtonLabels: () => listRemoveButtons().map((removeButton) => removeButton.getAttribute("aria-label")),
		pressButton: (buttonLabel: string) =>
			act(async () =>
				listRemoveButtons()
					.find((removeButton) => removeButton.getAttribute("aria-label") === buttonLabel)
					?.click(),
			),
	}
}
