import { fetchTopicUpdatesRecap } from "@carlnotes/client/topicUpdatesClient"
import { fetchUpdatesRecap } from "@carlnotes/client/updatesClient"
import type { TopicUpdatesRecapQuery } from "@carlnotes/contracts/topicUpdates"
import { type UseQueryResult, useQuery } from "@tanstack/react-query"

// drop inactive notes so back navigation checks permission before showing text again.
const UPDATES_RECAP_QUERY_KEY = "updates-recap"
const RECAP_QUERY_OPTIONS = { retry: false, staleTime: 60_000, gcTime: 0 } as const

/**
 * Returns the Home recap, null when absent and undefined while rechecking a previously visible note.
 */
export function useUpdatesRecap(userId: string | null): string | null | undefined {
	const recapQuery = useQuery({
		...RECAP_QUERY_OPTIONS,
		queryKey: [UPDATES_RECAP_QUERY_KEY, userId],
		queryFn: ({ signal }) => fetchUpdatesRecap(signal),
		enabled: userId !== null,
	})
	return recapQuery.isFetching && recapQuery.data ? undefined : toVisibleRecap(recapQuery)
}

/**
 * Keeps the note and its loading state with the page, audience, reader and window that requested it.
 */
export function useTopicUpdatesRecap(
	query: TopicUpdatesRecapQuery | null,
	userId: string | null,
): { data: string | null; isPending: boolean } {
	const recapQuery = useQuery({
		...RECAP_QUERY_OPTIONS,
		queryKey: [UPDATES_RECAP_QUERY_KEY, query, userId],
		queryFn: ({ signal }) => (query ? fetchTopicUpdatesRecap(query, signal) : null),
		enabled: query !== null,
	})
	return {
		data: toVisibleRecap(recapQuery),
		isPending: query !== null && (recapQuery.isPending || recapQuery.isFetching),
	}
}

// hide retained text while checking access and after a failed or paused request.
function toVisibleRecap(recapQuery: UseQueryResult<string | null>): string | null {
	return recapQuery.isSuccess && recapQuery.fetchStatus === "idle" ? recapQuery.data : null
}
