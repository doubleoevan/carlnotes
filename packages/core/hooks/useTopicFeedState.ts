import { fetchTopicFeed } from "@carlnotes/client/topicClient"
import { resourceKinds as allResourceKinds } from "@carlnotes/contracts/enums"
import type { TagMatchMode, TopicFindingFilter, TopicFindingSort } from "@carlnotes/contracts/findings"
import type { TopicFeedQuery, TopicFeedResponse } from "@carlnotes/contracts/topics"
import { onlineManager, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query"
import { type Dispatch, type SetStateAction, useCallback, useMemo, useState } from "react"
import { filterTopicFeed, type ResourceKind, toggleTopicResourceKind } from "../lib/topicFeed"
import { applyTopicFeedChanges, type TopicFindingChange } from "../lib/topicFindingChanges"
import { type TopicFeedHandlers, useTopicFindingActions } from "./useTopicFindingActions"

// the app supplies identity and optional visitor hydration
export type UseTopicFeedStateOptions = {
	userId: string | null
	isEnabled?: boolean
	visitorInitialData?: TopicFeedResponse
	pages?: TopicFeedQuery
	shouldUpdateOptimistically?: boolean
}
// the feed's filter controls and their setters
export type TopicFeedFilters = {
	// which findings show, and their order
	findingFilter: TopicFindingFilter
	setFindingFilter: Dispatch<SetStateAction<TopicFindingFilter>>
	sort: TopicFindingSort
	setSort: Dispatch<SetStateAction<TopicFindingSort>>
	// the kinds of resource shown, and whose bookmarks
	resourceKinds: Set<ResourceKind>
	toggleResourceKind: (resourceKind: ResourceKind) => void
	bookmarkScope: "mine" | "team"
	setBookmarkScope: Dispatch<SetStateAction<"mine" | "team">>
	// the tags a topic must have and how they match, and the reset of every filter
	tagFilters: string[]
	setTagFilters: Dispatch<SetStateAction<string[]>>
	tagMatchMode: TagMatchMode
	setTagMatchMode: Dispatch<SetStateAction<TagMatchMode>>
	resetFilters: () => void
}
// the filters with the feed, its read status, its refresh, and its finding actions
export type TopicFeedState = TopicFeedFilters & {
	// the feed, the visible and selected tags, and its read status
	topicFeed: TopicFeedResponse | null
	knownTags: string[]
	isLoading: boolean
	isError: boolean
	isFetching: boolean
	error: Error | null
	// the reload and reheat, the page a section opens, and the finding actions with their pending changes
	reloadTopicFeed: () => Promise<boolean>
	reheat: (reloadAdditionalPage?: () => Promise<boolean>) => Promise<void>
	reheatKey: number
	isReheating: boolean
	openTopicFeedPage?: (section: "yours" | "subscribed", pageIndex: number) => void
	handlers: TopicFeedHandlers
	pendingChanges: TopicFindingChange[]
}

/**
 * Owns the universal feed query, selection, refresh, and finding actions.
 */
export function useTopicFeedState({
	userId,
	visitorInitialData,
	pages,
	isEnabled: enabledByReader,
	shouldUpdateOptimistically = false,
}: UseTopicFeedStateOptions): TopicFeedState {
	// seed only the visitor's identity, keeping its first browser render fresh
	const isEnabled = enabledByReader ?? true
	const initialData = userId === null ? visitorInitialData : undefined
	const queryClient = useQueryClient()
	const filters = useTopicFeedFilters()
	// reset both feed sections as soon as the user or filters change
	const selection = JSON.stringify([userId, filters.tagFilters, filters.tagMatchMode, filters.sort])
	const [mobileFeedPageIndexes, setMobileFeedPageIndexes] = useState({ selection, yours: 0, subscribed: 0 })
	if (mobileFeedPageIndexes.selection !== selection) {
		setMobileFeedPageIndexes({ selection, yours: 0, subscribed: 0 })
	}
	const openTopicFeedPage = useCallback(
		(section: "yours" | "subscribed", pageIndex: number) =>
			setMobileFeedPageIndexes((previous) => ({ ...previous, [section]: pageIndex })),
		[],
	)
	const topicFeedRequest = toTopicFeedPageRequest(
		userId,
		pages,
		{ yours: mobileFeedPageIndexes.yours, subscribed: mobileFeedPageIndexes.subscribed },
		filters,
	)
	const query = useQuery({
		...topicFeedQueryOptions(userId, topicFeedRequest),
		enabled: isEnabled,
		placeholderData: (previous, query) => (query?.queryKey[1] === userId ? previous : undefined),
		initialData,
		...(initialData ? { staleTime: 60_000 } : enabledByReader === undefined ? { staleTime: 0 } : {}),
	})
	// When the last reader unmounts, a write or reheat can mark the feed stale for its next reader.
	const invalidateFeed = useCallback(
		() => queryClient.invalidateQueries({ queryKey: topicFeedQueryOptions(userId).queryKey, refetchType: "none" }),
		[queryClient, userId],
	)
	const actions = useTopicFindingActions({ userId, shouldUpdateOptimistically })
	const refresh = useTopicFeedRefresh(query.refetch, isEnabled, invalidateFeed)

	// apply tentative changes before selecting or ordering findings
	const presentedTopicFeed = useMemo(
		() => applyTopicFeedChanges(query.data ?? null, actions.pendingChanges),
		[query.data, actions.pendingChanges],
	)
	const topicFeed = useMemo(
		() => filterTopicFeed({ ...filters, topicFeed: presentedTopicFeed, bookmarkScope: "mine" }),
		[presentedTopicFeed, filters],
	)
	const knownTags = useMemo(() => {
		const tags = query.data?.sections.flatMap((section) => section.topics.flatMap((topic) => topic.tags)) ?? []
		return [...new Set([...tags, ...filters.tagFilters])].sort()
	}, [query.data, filters.tagFilters])
	return useMemo(
		() => ({
			...filters,
			...actions,
			...refresh,
			openTopicFeedPage,
			topicFeed,
			knownTags,
			isLoading: query.isPending,
			isFetching: query.isFetching,
			isError: query.isError,
			error: query.error,
		}),
		[
			filters,
			actions,
			refresh,
			openTopicFeedPage,
			topicFeed,
			knownTags,
			query.isPending,
			query.isFetching,
			query.isError,
			query.error,
		],
	)
}

/**
 * Keeps feed selection independent of queries and platform navigation.
 */
export function useTopicFeedFilters(): TopicFeedFilters {
	// the defaults shared by the home feed and topic screens
	const [findingFilter, setFindingFilter] = useState<TopicFindingFilter>("all")
	const [sort, setSort] = useState<TopicFindingSort>("relevant")
	const [resourceKinds, setResourceKinds] = useState(() => new Set<ResourceKind>(allResourceKinds))
	const [bookmarkScope, setBookmarkScope] = useState<"mine" | "team">("mine")
	const [tagFilters, setTagFilters] = useState<string[]>([])
	const [tagMatchMode, setTagMatchMode] = useState<TagMatchMode>("any")

	// reset the controls when the app reports navigation
	const resetFilters = useCallback((): void => {
		setFindingFilter("all")
		setSort("relevant")
		setResourceKinds(new Set(allResourceKinds))
		setBookmarkScope("mine")
		setTagFilters([])
		setTagMatchMode("any")
	}, [])
	// turn one kind of resource on or off
	const toggleResourceKind = useCallback((resourceKind: ResourceKind): void => {
		setResourceKinds((currentResourceKinds) =>
			toggleTopicResourceKind({ resourceKinds: currentResourceKinds, resourceKind }),
		)
	}, [])
	return useMemo(
		() => ({
			findingFilter,
			setFindingFilter,
			sort,
			setSort,
			resourceKinds,
			toggleResourceKind,
			bookmarkScope,
			setBookmarkScope,
			tagFilters,
			setTagFilters,
			tagMatchMode,
			setTagMatchMode,
			resetFilters,
		}),
		[findingFilter, sort, resourceKinds, toggleResourceKind, bookmarkScope, tagFilters, tagMatchMode, resetFilters],
	)
}

/** The same identity and short freshness window serve intent prefetches and mounted readers. */
// biome-ignore lint/nursery/useExplicitReturnType: queryOptions tags the key with the inferred response for cache readers.
export function topicFeedQueryOptions(userId: string | null, pages?: TopicFeedQuery) {
	return queryOptions({
		queryKey: pages ? ["topic-feed", userId, pages] : ["topic-feed", userId],
		staleTime: 5_000,
		// Only the offline snapshot needs to stay in memory after its last reader leaves.
		...(pages ? { gcTime: 0 } : {}),
		queryFn: () => loadTopicFeed(pages),
	})
}

// Keep the first mobile page on the same key as its offline snapshot.
function toTopicFeedPageRequest(
	userId: string | null,
	pages: TopicFeedQuery | undefined,
	mobileFeedPageIndexes: TopicFeedQuery,
	filters: TopicFeedFilters,
): TopicFeedQuery | undefined {
	if (!userId) {
		return undefined
	}
	const pageIndexes = pages ?? mobileFeedPageIndexes
	if (filters.tagFilters.length || filters.sort === "trending" || pageIndexes.topicFeedKindsQuery) {
		return {
			...pageIndexes,
			tags: filters.tagFilters,
			tagMatchMode: filters.tagMatchMode,
			isTrending: filters.sort === "trending",
		}
	}
	return pages || mobileFeedPageIndexes.yours || mobileFeedPageIndexes.subscribed ? pageIndexes : undefined
}

// log a failed read before Query records its error
async function loadTopicFeed(pages?: TopicFeedQuery): Promise<TopicFeedResponse> {
	try {
		return await fetchTopicFeed(true, pages)
	} catch (error) {
		console.error("feed load failed", error)
		throw error
	}
}

// advance the refresh generation only when every requested read succeeds
function useTopicFeedRefresh(
	refetch: () => Promise<{ isSuccess: boolean }>,
	isEnabled: boolean,
	invalidate: () => Promise<void>,
): Pick<TopicFeedState, "reloadTopicFeed" | "reheat" | "reheatKey" | "isReheating"> {
	// report offline immediately instead of awaiting a paused query
	const [reheatKey, setReheatKey] = useState(0)
	const [isReheating, setIsReheating] = useState(false)
	// mark the feed stale, then read it again while a reader has it open and the app is online
	const reloadTopicFeed = useCallback(async (): Promise<boolean> => {
		await invalidate()
		if (!isEnabled) {
			return true
		}
		return onlineManager.isOnline() && (await refetch()).isSuccess
	}, [refetch, isEnabled, invalidate])
	// reload the feed and any other page, and replay the animation once every read succeeds
	const reheat = useCallback(
		async (reloadAdditionalPage?: () => Promise<boolean>): Promise<void> => {
			if (!onlineManager.isOnline()) {
				return
			}
			// the skeleton shows while the reads run
			setIsReheating(true)
			// a failed read keeps the current animation key
			try {
				const refreshResults = await Promise.all([reloadTopicFeed(), reloadAdditionalPage?.() ?? true])
				if (refreshResults.every(Boolean)) {
					setReheatKey((previousKey) => previousKey + 1)
				}
			} catch (error) {
				// log a failed read, then hide the skeleton either way
				console.error("feed refresh failed", error)
			} finally {
				setIsReheating(false)
			}
		},
		[reloadTopicFeed],
	)
	return useMemo(
		() => ({ reheatKey, isReheating, reheat, reloadTopicFeed }),
		[reheatKey, isReheating, reheat, reloadTopicFeed],
	)
}
