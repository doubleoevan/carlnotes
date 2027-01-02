// the modal where an admin adds and removes other admins
import { fetchUserSearchPage, sendUserRole } from "@carlnotes/client/billingClient"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, userEvent, waitFor } from "storybook/test"
import { STORY_ADMIN } from "../../../.storybook/fixtures"
import { mockUserSearch } from "../../../.storybook/fixtures/adminUsers"
import { toOwnFrameDocs } from "../../../.storybook/parameters"
import { findVisibleByRole } from "../../../.storybook/play"
import { ManageAdminsModal } from "./ManageAdminsModal"

// the admins and the users come from the story people
const meta = {
	title: "Admin/ManageAdminsModal",
	component: ManageAdminsModal,
	args: { signedInUserId: STORY_ADMIN.userId, onClose: fn(), onChanged: fn() },
	argTypes: {
		signedInUserId: { table: { disable: true } },
		onClose: { control: false },
		onChanged: { control: false },
	},
	parameters: { session: "admin", docs: toOwnFrameDocs(420) },
	beforeEach: () => {
		mockUserSearch({ adminUsernames: ["evan"] })
		mocked(sendUserRole).mockResolvedValue(true)
	},
} satisfies Meta<typeof ManageAdminsModal>
export default meta
type Story = StoryObj<typeof meta>

// the signed-in admin comes first and can't remove themselves
export const AdminList: Story = {
	play: async () => {
		await findVisibleByRole("button", { name: "Remove evan as admin" })
		await expect(screen.queryByRole("button", { name: "Remove laura as admin" })).not.toBeInTheDocument()
	},
}

// a pick from the search makes a user an admin
export const AddingAnAdmin: Story = {
	play: async ({ args }) => {
		await userEvent.click(await findVisibleByRole("button", { name: /Add an admin/ }))
		await userEvent.click(await findVisibleByRole("button", { name: /carlos/ }))
		await waitFor(() => expect(args.onChanged).toHaveBeenCalledWith({ id: "user-carlos", role: "admin" }))
		await expect(sendUserRole).toHaveBeenCalledWith("user-carlos", "admin")
	},
}

// removing an admin makes them a user again
export const RemovingAnAdmin: Story = {
	play: async ({ args }) => {
		await userEvent.click(await findVisibleByRole("button", { name: "Remove evan as admin" }))
		await waitFor(() => expect(args.onChanged).toHaveBeenCalledWith({ id: "user-evan", role: "user" }))
		await expect(sendUserRole).toHaveBeenCalledWith("user-evan", "user")
	},
}

// the admins didn't load
export const LoadFailed: Story = {
	beforeEach: () => {
		mocked(fetchUserSearchPage).mockRejectedValue(new Error("the story's search fails"))
	},
	play: async () => {
		await findVisibleByRole("button", { name: "Try again" })
	},
}
