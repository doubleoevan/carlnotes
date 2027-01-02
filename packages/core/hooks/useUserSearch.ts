// the users that an admin's search finds by email or username, a page at a time
import { fetchUserSearchPage } from "@carlnotes/client/billingClient"
import type { SearchedUser } from "@carlnotes/contracts/admin"
import { keepPreviousData, type UseInfiniteQueryResult, useInfiniteQuery } from "@tanstack/react-query"

// the query key that every page of a user search starts with
export const USER_SEARCH_QUERY_KEY = "user-search"

/**
 * Loads the users of one role, or of every role, whose email or username contains the search text.
 * The last list stays while the next search loads.
 */
export function useUserSearch({
	signedInUserId,
	searchedRole,
	searchText = "",
	isEnabled = true,
}: {
	signedInUserId: string
	searchedRole?: "admin" | "user"
	searchText?: string
	isEnabled?: boolean
}): UseInfiniteQueryResult<SearchedUser[]> {
	return useInfiniteQuery({
		queryKey: [USER_SEARCH_QUERY_KEY, signedInUserId, searchedRole, searchText],
		queryFn: ({ pageParam, signal }) =>
			fetchUserSearchPage({ role: searchedRole, searchText, userPageCursor: pageParam, signal }),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (lastUserSearchPage) => lastUserSearchPage.userPageCursor ?? undefined,
		select: (userSearchData) => userSearchData.pages.flatMap((userSearchPage) => userSearchPage.users),
		placeholderData: keepPreviousData,
		enabled: isEnabled,
		gcTime: 0,
		retry: false,
	})
}
