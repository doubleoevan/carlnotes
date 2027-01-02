// a field that opens an admin's search for a user by email or username, and the list of the found users
import type { SearchedUser } from "@carlnotes/contracts/admin"
import { type ComponentType, type ReactNode, useState } from "react"
import { useUserSearch } from "../hooks/useUserSearch"
import { toSearchedUserText, toUserSearchRows } from "../lib/userSearch"

export type UserSearchMenuProps = {
	signedInUserId: string
	// the role of the users to search. every role by default
	searchedRole?: "admin" | "user"
	// label says what the field is for. the field shows placeholder while nobody is picked
	label: string
	placeholder: string
	// the user or the address that the field shows
	pickedUser?: SearchedUser
	pickedEmail?: string
	onPickUser: (user: SearchedUser) => void
	// picks a searched email address that no account has. without onPickEmail the menu offers users only
	onPickEmail?: (email: string) => void
}

// each app's field and panel, with the search input, the rows and the lines of text
export type UserSearchMenuElements = {
	Menu: ComponentType<{
		label: string
		fieldText: string
		// false while the field shows its placeholder, which fades
		isPersonPicked: boolean
		pickedUser?: SearchedUser
		isOpen: boolean
		onOpenChange: (isOpen: boolean) => void
		children: ReactNode
	}>
	SearchInput: ComponentType<{ label: string; placeholder: string; value: string; onChange: (value: string) => void }>
	Rows: ComponentType<{ children: ReactNode }>
	// a found user with their avatar, or an address without an account. the detail fades
	PersonRow: ComponentType<{ user?: SearchedUser; name: string; detail: string; onPress: () => void }>
	MoreButton: ComponentType<{ label: string; isDisabled: boolean; onPress: () => void }>
	Loading: ComponentType
	Line: ComponentType<{ text: string; isAlert?: boolean }>
}

/**
 * Finds a user by email or username. A pick closes the list and clears the search for the next open.
 */
export function UserSearchMenu({
	signedInUserId,
	searchedRole,
	label,
	placeholder,
	pickedUser,
	pickedEmail,
	onPickUser,
	onPickEmail,
	elements: { Menu, SearchInput, Rows, PersonRow, MoreButton, Loading, Line },
}: UserSearchMenuProps & { elements: UserSearchMenuElements }) {
	// search only while the list is open
	const [isOpen, setIsOpen] = useState(false)
	const [searchText, setSearchText] = useState("")
	const userSearch = useUserSearch({
		signedInUserId,
		searchedRole,
		searchText: searchText.trim(),
		isEnabled: isOpen,
	})
	const { otherUsers, emailWithoutAccount } = toUserSearchRows({
		foundUsers: userSearch.data ?? [],
		signedInUserId,
		searchText,
	})

	// offer the address only after its own search, because the last list still shows while the next search loads
	const pickableEmail =
		onPickEmail && userSearch.isSuccess && !userSearch.isPlaceholderData ? emailWithoutAccount : null

	// close the list and clear the search for the next open
	const closeMenu = (): void => {
		setIsOpen(false)
		setSearchText("")
	}
	return (
		<Menu
			label={label}
			fieldText={pickedUser ? toSearchedUserText(pickedUser) : (pickedEmail ?? placeholder)}
			isPersonPicked={Boolean(pickedUser ?? pickedEmail)}
			pickedUser={pickedUser}
			isOpen={isOpen}
			onOpenChange={setIsOpen}
		>
			{/* the search, then the people that it finds */}
			<SearchInput label="Filter the users" placeholder="Search…" value={searchText} onChange={setSearchText} />
			<Rows>
				{otherUsers.map((user) => (
					<PersonRow
						key={user.id}
						user={user}
						name={user.username}
						detail={user.email}
						onPress={() => {
							onPickUser(user)
							closeMenu()
						}}
					/>
				))}
				{pickableEmail && (
					<PersonRow
						name={pickableEmail}
						detail="No account yet"
						onPress={() => {
							onPickEmail?.(pickableEmail)
							closeMenu()
						}}
					/>
				)}
				{/* the next page of users, if another follows */}
				{userSearch.hasNextPage && (
					<MoreButton
						label="Show more users"
						isDisabled={userSearch.isFetchingNextPage}
						onPress={() => void userSearch.fetchNextPage()}
					/>
				)}
			</Rows>
			{/* loading, a failed load, or nobody found */}
			{userSearch.isPending && <Loading />}
			{userSearch.isError && <Line isAlert text="Couldn’t load users." />}
			{userSearch.isSuccess && otherUsers.length === 0 && !pickableEmail && <Line text="No matching user." />}
		</Menu>
	)
}
