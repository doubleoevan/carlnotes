// what an admin's user search lists: the found users, and the searched email address if no account has it
import type { SearchedUser } from "@carlnotes/contracts/admin"
import { inviteEmailAddress } from "@carlnotes/contracts/invites"

/**
 * Returns the found users without the signed-in user, and the searched email address if no found user has it.
 */
export function toUserSearchRows({
	foundUsers,
	signedInUserId,
	searchText,
}: {
	foundUsers: SearchedUser[]
	signedInUserId: string
	searchText: string
}): { otherUsers: SearchedUser[]; emailWithoutAccount: string | null } {
	// compare addresses in lowercase, as the api stores them
	const parsedSearchText = inviteEmailAddress.safeParse(searchText)
	const isSearchedEmailTaken = foundUsers.some((foundUser) => foundUser.email.toLowerCase() === parsedSearchText.data)
	return {
		otherUsers: foundUsers.filter((foundUser) => foundUser.id !== signedInUserId),
		emailWithoutAccount: parsedSearchText.success && !isSearchedEmailTaken ? parsedSearchText.data : null,
	}
}

/**
 * Returns a found user's username and email address as one text.
 */
export function toSearchedUserText({ username, email }: Pick<SearchedUser, "username" | "email">): string {
	return `${username} · ${email}`
}
