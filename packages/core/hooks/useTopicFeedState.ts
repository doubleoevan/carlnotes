import { fetchTopicFeed } from "@carlnotes/client/topicClient"
import { resourceKinds as allResourceKinds } from "@carlnotes/contracts/enums"
import type { TagMatchMode, TopicFindingFilter, TopicFindingSort } from "@carlnotes/contracts/findings"
import type { TopicFeedPageIndexes, TopicFeedResponse } from "@carlnotes/contracts/topics"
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
	pages?: TopicFeedPageIndexes
	shouldUpdateOptimistically?: boolean
}
export type TopicFeedFilters = {
	findingFilter: TopicFindingFilter
	setFindingFilter: Dispatch<SetStateAction<TopicFindingFilter>>
	sort: TopicFindingSort
	setSort: Dispatch<SetStateAction<TopicFindingSort>>
	resourceKinds: Set<ResourceKind>
	toggleResourceKind: (resourceKind: ResourceKind) => void
	bookmarkScope: "mine" | "team"
	setBookmarkScope: Dispatch<SetStateAction<"mine" | "team">>
	tagFilters: string[]
	setTagFilters: Dispatch<SetStateAction<string[]>>
	tagMatchMode: TagMatchMode
	setTagMatchMode: Dispatch<SetStateAction<TagMatchMode>>
	resetFilters: () => void
}
export type TopicFeedState = TopicFeedFilters & {
	topicFeed: TopicFeedResponse | null
	knownTags: string[]
	isLoading: boolean
	isError: boolean
	isFetching: boolean
	error: Error | null
	reloadTopicFeed: () => Promise<boolean>
	reheat: (reloadAdditionalPage?: () => Promise<boolean>) => Promise<void>
	reheatKey: number
	isReheating: boolean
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
	const requestedTopicFeedPages =
		userId && !filters.tagFilters.length && filters.sort !== "trending" ? pages : undefined
	const query = useQuery({
		...topicFeedQueryOptions(userId, requestedTopicFeedPages),
		enabled: isEnabled,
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
		const tags =
			query.data?.sections.flatMap((section) => section.allTags ?? section.topics.flatMap((topic) => topic.tags)) ?? []
		return [...new Set(tags)].sort()
	}, [query.data])
	return useMemo(
		() => ({
			...filters,
			...actions,
			...refresh,
			topicFeed,
			knownTags,
			isLoading: query.isPending,
			isFetching: query.isFetching,
			isError: query.isError,
			error: query.error,
		}),
		[filters, actions, refresh, topicFeed, knownTags, query.isPending, query.isFetching, query.isError, query.error],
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
export function topicFeedQueryOptions(userId: string | null, pages?: TopicFeedPageIndexes) {
	return queryOptions({
		queryKey: pages ? ["topic-feed", userId, pages] : ["topic-feed", userId],
		staleTime: 5_000,
		queryFn: () => loadTopicFeed(pages),
	})
}

// log a failed read before Query records its error
async function loadTopicFeed(pages?: TopicFeedPageIndexes): Promise<TopicFeedResponse> {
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
	const reloadTopicFeed = useCallback(async (): Promise<boolean> => {
		if (!isEnabled) {
			await invalidate()
			return true
		}
		return onlineManager.isOnline() && (await refetch()).isSuccess
	}, [refetch, isEnabled, invalidate])
	const reheat = useCallback(
		async (reloadAdditionalPage?: () => Promise<boolean>): Promise<void> => {
			if (!onlineManager.isOnline()) {
				return
			}
			setIsReheating(true)
			try {
				const refreshResults = await Promise.all([reloadTopicFeed(), reloadAdditionalPage?.() ?? true])
				if (refreshResults.every(Boolean)) {
					setReheatKey((previousKey) => previousKey + 1)
				}
			} catch (error) {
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
