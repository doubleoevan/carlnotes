// the field that opens an admin's search for a user, as Manage admins and a transfer use it
import { fetchUserSearchPage } from "@carlnotes/client/billingClient"
import { TRANSFER_STORY_RECIPIENT_EMAIL } from "@carlnotes/core/lib/topicTransferStories"
import type { Meta, StoryObj } from "@storybook/tanstack-react"
import { expect, fn, mocked, screen, userEvent } from "storybook/test"
import { STORY_ADMIN } from "../../../.storybook/fixtures"
import { mockUserSearch } from "../../../.storybook/fixtures/adminUsers"
import { findVisibleByRole, findVisibleByText } from "../../../.storybook/play"
import { UserSearchMenu } from "./UserSearchMenu"

// the search finds the story people
const meta = {
	title: "Common/UserSearchMenu",
	component: UserSearchMenu,
	args: {
		signedInUserId: STORY_ADMIN.userId,
		label: "New owner",
		placeholder: "find by username or email…",
		onPickUser: fn(),
		onPickEmail: fn(),
	},
	argTypes: {
		signedInUserId: { table: { disable: true } },
		pickedUser: { control: false },
		onPickUser: { control: false },
		onPickEmail: { control: false },
	},
	parameters: { surface: "card" },
	decorators: [
		(Story) => (
			<div className="w-80 max-w-full">
				<Story />
			</div>
		),
	],
	beforeEach: () => mockUserSearch(),
} satisfies Meta<typeof UserSearchMenu>
export default meta
type Story = StoryObj<typeof meta>

// nobody is picked yet
export const NobodyPicked: Story = {}

// the list holds people of every role, but never the admin who searches
export const PeopleList: Story = {
	play: async ({ canvas, args }) => {
		await userEvent.click(canvas.getByRole("button", { name: /New owner/ }))
		await expect(await findVisibleByRole("button", { name: /vienna/ })).toBeVisible()
		await expect(screen.queryByRole("button", { name: /laura/ })).not.toBeInTheDocument()

		// a pick closes the list and calls onPickUser with the user
		await userEvent.click(screen.getByRole("button", { name: /carlos/ }))
		await expect(args.onPickUser).toHaveBeenCalledWith(expect.objectContaining({ username: "carlos" }))
		await userEvent.click(await canvas.findByRole("button", { name: /New owner/ }))
		await findVisibleByRole("button", { name: /vienna/ })
	},
}

// a full address that no account has is offered as a row
export const EmailAddressWithoutAccount: Story = {
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: /New owner/ }))
		await userEvent.type(
			await findVisibleByRole("textbox", { name: "Filter the users" }),
			TRANSFER_STORY_RECIPIENT_EMAIL,
		)
		await expect(await findVisibleByText(/No account yet/)).toBeVisible()
	},
}

// nobody matches, and the search offers no address, as in Manage admins
export const NoMatchingUser: Story = {
	args: { onPickEmail: undefined, label: "Add an admin", placeholder: "add by email…", searchedRole: "user" },
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: /Add an admin/ }))
		await userEvent.type(
			await findVisibleByRole("textbox", { name: "Filter the users" }),
			TRANSFER_STORY_RECIPIENT_EMAIL,
		)
		await expect(await findVisibleByText("No matching user.")).toBeVisible()
	},
}

// the picked person with their avatar
export const PersonPicked: Story = {
	args: {
		pickedUser: {
			id: "user-carlos",
			username: "carlos",
			email: "carlos@example.com",
			role: "user",
			avatarVersion: null,
		},
	},
}

// the picked address
export const EmailAddressPicked: Story = { args: { pickedEmail: TRANSFER_STORY_RECIPIENT_EMAIL } }

// the search failed
export const SearchFailed: Story = {
	beforeEach: () => {
		mocked(fetchUserSearchPage).mockRejectedValue(new Error("the story's search fails"))
	},
	play: async ({ canvas }) => {
		await userEvent.click(canvas.getByRole("button", { name: /New owner/ }))
		await expect(await findVisibleByText("Couldn’t load users.")).toBeVisible()
	},
}
