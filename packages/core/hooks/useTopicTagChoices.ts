import { authClient } from "@carlnotes/client/authClient"
import { fetchTopicTags } from "@carlnotes/client/topicClient"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useEffect, useMemo } from "react"

/** Keep visible tags usable while an open picker reads the rest of the account's choices. */
export function useTopicTagChoices(isOpen: boolean, visibleTags: string[]) {
	// Keep the personal list separate from the feed and from every other account.
	const userId = authClient().useSession().data?.user.id
	const enabled = Boolean(userId && isOpen)
	const { data, hasNextPage, isFetching, isError, fetchNextPage, refetch } = useInfiniteQuery({
		queryKey: ["topic-tag-choices", userId],
		enabled,
		gcTime: 0,
		retry: false,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam, signal }) => fetchTopicTags(pageParam, signal),
		getNextPageParam: (page) => page.nextCursor,
	})

	// Stop requesting pages when the picker closes. A failed request leaves the feed intact.
	useEffect(() => {
		if (enabled && hasNextPage && !isFetching && !isError) {
			void fetchNextPage()
		}
	}, [enabled, hasNextPage, isFetching, isError, fetchNextPage])
	const choices = useMemo(
		() =>
			enabled && data ? [...new Set([...visibleTags, ...data.pages.flatMap((page) => page.tags)])].sort() : visibleTags,
		[data, enabled, visibleTags],
	)
	return { choices, isLoading: enabled && isFetching, retry: enabled && isError ? () => void refetch() : undefined }
}
