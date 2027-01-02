// the field that opens an admin's search for a user in a sheet
import type { SearchedUser, UserSearchPage } from "@carlnotes/contracts/admin"
import { USER_SEARCH_QUERY_KEY } from "@carlnotes/core/hooks/useUserSearch"
import { TRANSFER_STORY_RECIPIENT, TRANSFER_STORY_RECIPIENT_EMAIL } from "@carlnotes/core/lib/topicTransferStories"
import type { Meta, StoryObj } from "@storybook/react-native"
import { type InfiniteData, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { type ComponentProps, useState } from "react"
import { View } from "react-native"
import { UserSearchMenu } from "./UserSearchMenu"

// a press opens the sheet with the two people below. a typed search would need the api
const meta = {
	title: "Common/UserSearchMenu",
	component: UserSearchMenuExample,
	parameters: { webReference: "apps/web/src/components/common/UserSearchMenu.tsx, as a native sheet" },
} satisfies Meta<typeof UserSearchMenuExample>
export default meta
type Story = StoryObj<typeof meta>
export const NobodyPicked: Story = { args: {} }
export const PersonPicked: Story = { args: { pickedUser: TRANSFER_STORY_RECIPIENT } }
export const EmailAddressPicked: Story = { args: { pickedEmail: TRANSFER_STORY_RECIPIENT_EMAIL } }

// the people that the sheet lists
const FOUND_USERS: SearchedUser[] = [
	TRANSFER_STORY_RECIPIENT,
	{ id: "user-carlos", username: "carlos", email: "carlos@example.com", role: "admin", avatarVersion: null },
]

// keep the found people in a query client of the story's own
function UserSearchMenuExample(props: Pick<ComponentProps<typeof UserSearchMenu>, "pickedUser" | "pickedEmail">) {
	const [queryClient] = useState(() => {
		const storyQueryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
		storyQueryClient.setQueryData<InfiniteData<UserSearchPage>>([USER_SEARCH_QUERY_KEY, "user-laura", undefined, ""], {
			pages: [{ users: FOUND_USERS, userPageCursor: null }],
			pageParams: [undefined],
		})
		return storyQueryClient
	})
	return (
		<QueryClientProvider client={queryClient}>
			<View className="w-full">
				<UserSearchMenu
					signedInUserId="user-laura"
					label="New owner"
					placeholder="find by username or email…"
					onPickUser={() => {}}
					onPickEmail={() => {}}
					{...props}
				/>
			</View>
		</QueryClientProvider>
	)
}
