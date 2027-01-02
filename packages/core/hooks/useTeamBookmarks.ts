import { fetchTeamBookmarks } from "@carlnotes/client/topicFindingClient"
import type { TopicFinding } from "@carlnotes/contracts/findings"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useMemo } from "react"

/** Load one page of member names on each request. */
export function useTeamBookmarks({ findingId, teamBookmarks, teamBookmarkCount }: TopicFinding) {
	// Older responses already include the full list.
	const previewCursor = teamBookmarks.at(-1)?.userId
	const { data, hasNextPage, isError, isFetching, fetchNextPage } = useInfiniteQuery({
		queryKey: ["team-bookmarks", findingId, previewCursor, teamBookmarkCount],
		enabled: false,
		gcTime: 0,
		initialPageParam: previewCursor ?? "",
		queryFn: ({ pageParam, signal }) => fetchTeamBookmarks(findingId, pageParam, signal),
		getNextPageParam: (page) => page.nextCursor,
	})

	// Keep the preview in place until the reader requests more names.
	const members = useMemo(
		() => (data ? [...teamBookmarks, ...data.pages.flatMap((page) => page.bookmarks)] : teamBookmarks),
		[teamBookmarks, data],
	)
	const remainingMemberCount = Math.max(0, (teamBookmarkCount ?? 0) - members.length)
	const canLoadMore = Boolean(previewCursor) && (data ? hasNextPage : remainingMemberCount > 0)
	return {
		members,
		remainingMemberCount,
		canLoadMore,
		isFetching,
		isError,
		loadMore: () => fetchNextPage({ cancelRefetch: false }),
	}
}
