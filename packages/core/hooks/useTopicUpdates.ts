import {
	addTopicUpdatesWriteListener,
	fetchHomeTopicUpdates,
	fetchProfileTopicUpdates,
	fetchTeamTopicUpdates,
} from "@carlnotes/client/topicUpdatesClient"
import type { ProfileAudience } from "@carlnotes/contracts/profiles"
import {
	DEFAULT_TOPIC_UPDATES_WINDOW,
	type TopicUpdatesPageQuery,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
} from "@carlnotes/contracts/topicUpdates"
import { type QueryClient, type UseQueryResult, useQuery } from "@tanstack/react-query"
import { useEffect } from "react"

// The existing cache key and freshness period for a Topic updates page.
const TOPIC_UPDATES_QUERY_KEY = "news"
const TOPIC_UPDATES_STALE_MS = 60_000

/**
 * A read of one page of the news in place of the api's, such as an MCP view's tool call.
 */
export type TopicUpdatesPageLoader = (pageQuery: TopicUpdatesPageQuery) => Promise<TopicUpdatesResponse>

// whose news it is, or null for the signed-in user's own, who reads it, the window, the page, the first page of the
// first window if it is already read, that window, and the read that replaces the api's
type UseTopicUpdatesOptions = {
	profileUserId: string | null
	teamId?: string
	userId: string | null
	sessionCacheKey?: string
	window: TopicUpdatesWindow
	page: number
	// an explicit visitor audience requests the public profile
	audience?: ProfileAudience
	// the first window's first page, that window, the week unless named, and the read in place of the api's
	firstPage?: TopicUpdatesResponse
	firstWindow?: TopicUpdatesWindow
	loadTopicUpdatesPage?: TopicUpdatesPageLoader
}

/**
 * Reads one numbered page of a window's news. A profile's news reads for anyone, and the user's own needs a session.
 * A page passes back the cursor the window's first page returned, so every page reads the same rows, and a page's rows
 * stay on screen while another page of the same window loads.
 */
export function useTopicUpdates({
	profileUserId,
	teamId,
	userId,
	sessionCacheKey,
	window,
	page,
	audience = "user",
	firstPage,
	firstWindow = DEFAULT_TOPIC_UPDATES_WINDOW,
	loadTopicUpdatesPage,
}: UseTopicUpdatesOptions): UseQueryResult<TopicUpdatesResponse> {
	// Keep the first page's cache key compatible with server-provided pages and the native reading cache.
	const toQueryKey = (pageNumber: number, cursor?: string): unknown[] => [
		TOPIC_UPDATES_QUERY_KEY,
		profileUserId,
		sessionCacheKey ?? userId,
		window,
		pageNumber,
		audience,
		...(pageNumber > 1 ? [teamId, cursor] : teamId ? [teamId] : []),
	]
	const enabled = Boolean(teamId) || profileUserId !== null || userId !== null || sessionCacheKey !== undefined
	const options = {
		meta: { userId: profileUserId && audience === "visitor" ? null : userId },
		staleTime: TOPIC_UPDATES_STALE_MS,
	}
	function readPage(
		pageNumber: number,
		cursor: string | undefined,
		signal: AbortSignal,
	): Promise<TopicUpdatesResponse> {
		// prefer the supplied page loader
		const query = { window, page: pageNumber, cursor }
		if (loadTopicUpdatesPage) {
			return loadTopicUpdatesPage(query)
		}
		// select the team, profile or home news feed
		if (teamId) {
			return fetchTeamTopicUpdates(teamId, query, signal)
		}
		return profileUserId
			? fetchProfileTopicUpdates(profileUserId, { ...query, audience }, signal)
			: fetchHomeTopicUpdates(query, signal)
	}

	// Observe the first page throughout navigation. Its cursor changes when a refresh includes newer events.
	const firstPageKey = toQueryKey(1)
	const first = useQuery({
		...options,
		queryKey: firstPageKey,
		queryFn: ({ signal }) => readPage(1, undefined, signal),
		enabled,
		initialData: window === firstWindow && audience === "user" ? firstPage : undefined,
	})
	const cursor = page === 1 ? undefined : first.data?.cursor

	// Pin each later page and its in-flight reads to the cursor that selected those rows.
	const later = useQuery({
		...options,
		queryKey: toQueryKey(page, cursor),
		queryFn: ({ signal }) => readPage(page, cursor, signal),
		enabled: enabled && page > 1 && cursor !== undefined,
		// Keep rows visible during navigation only within this reader's scope and this exact window of events.
		placeholderData: (previousPage, previousQuery) =>
			previousPage?.cursor === cursor &&
			previousQuery?.queryKey[1] === profileUserId &&
			previousQuery?.queryKey[2] === (sessionCacheKey ?? userId) &&
			previousQuery?.queryKey[3] === window &&
			previousQuery.queryKey[5] === audience &&
			previousQuery.queryKey[6] === teamId
				? previousPage
				: undefined,
	})
	return page === 1 || !first.data ? first : later
}

/**
 * Reads every news page again after each of the signed-in user's own writes that their news shows, so a page held for
 * its fresh minute never hides the user's own Comment, reaction, Topic Post, or follow. An app calls it once with the
 * query client every page shares.
 */
export function useTopicUpdatesWriteInvalidation(queryClient: QueryClient): void {
	useEffect(
		() =>
			addTopicUpdatesWriteListener(() => void queryClient.invalidateQueries({ queryKey: [TOPIC_UPDATES_QUERY_KEY] })),
		[queryClient],
	)
}
