import { fetchTopicUpdatesRecap } from "@carlnotes/client/topicUpdatesClient"
import { fetchUpdatesRecap } from "@carlnotes/client/updatesClient"
import type { TopicUpdatesRecapQuery } from "@carlnotes/contracts/topicUpdates"
import { useQuery } from "@tanstack/react-query"

// the query key the day's recap is cached under, and how long back navigation still finds it
const UPDATES_RECAP_QUERY_KEY = "updates-recap"
const UPDATES_RECAP_CACHE_MS = 60 * 60_000

/**
 * Reads the day's recap for the signed-in user's home, or null without one. A failed read shows no recap and waits
 * for the next visit.
 */
export function useUpdatesRecap(userId: string | null): string | null {
	const { data: recap } = useQuery({
		queryKey: [UPDATES_RECAP_QUERY_KEY, userId],
		queryFn: ({ signal }) => fetchUpdatesRecap(signal),
		enabled: userId !== null,
		retry: false,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: UPDATES_RECAP_CACHE_MS,
	})
	return recap ?? null
}

/** Keeps the note and its loading state with the page, audience, reader and window that requested it. */
export function useTopicUpdatesRecap(query: TopicUpdatesRecapQuery | null, userId: string | null) {
	return useQuery({
		queryKey: [UPDATES_RECAP_QUERY_KEY, query, userId],
		queryFn: ({ signal }) => (query ? fetchTopicUpdatesRecap(query, signal) : null),
		enabled: query !== null,
		retry: false,
		staleTime: 60_000,
	})
}
