import { fetchProfileTeamStatuses } from "@carlnotes/client/profileClient"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useEffect, useMemo } from "react"

/** Keep each profile's Team Up choices scoped to the signed-in account. */
export function useProfileTeamStatuses(sessionUserId: string | undefined, profileUserId: string) {
	// Release private membership rows on sign-out and profile changes.
	const query = useInfiniteQuery({
		queryKey: ["profile-team-statuses", sessionUserId, profileUserId],
		enabled: Boolean(sessionUserId),
		gcTime: 0,
		initialPageParam: "",
		queryFn: ({ pageParam }) => fetchProfileTeamStatuses(profileUserId, pageParam),
		getNextPageParam: (page) => page.nextCursor,
	})

	// Keep loaded choices available if a later page fails. Reopening the menu retries.
	const { data, hasNextPage, isFetching, isError, fetchNextPage, refetch, error } = query
	useEffect(() => {
		if (sessionUserId && hasNextPage && !isFetching && !isError) {
			void fetchNextPage()
		}
	}, [sessionUserId, hasNextPage, isFetching, isError, fetchNextPage])

	// Share loaded Teams with the profile's chat context.
	const profileTeamStatuses = useMemo(
		() => data?.pages.flatMap((page) => page.teams) ?? (error ? [] : null),
		[data, error],
	)
	function handleLoadProfileTeamStatuses() {
		if (sessionUserId) {
			void refetch()
		}
	}
	return { profileTeamStatuses, handleLoadProfileTeamStatuses, error }
}
