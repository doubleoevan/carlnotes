import { authClient } from "@carlnotes/client/authClient"
import { CARDS_PAGE_MAX } from "@carlnotes/contracts/cardPages"
import { type TopicFeedState, topicFeedQueryOptions, useTopicFeedState } from "@carlnotes/core/hooks/useTopicFeedState"
import type { TopicFeedHandlers } from "@carlnotes/core/hooks/useTopicFindingActions"
import { toTopicFeedKindsQuery } from "@carlnotes/core/lib/searchResultKindCards"
import { useQueryClient } from "@tanstack/react-query"
import { getRouteApi, useLocation, useMatch } from "@tanstack/react-router"
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react"
import { useSearchBarResultKinds } from "@/stores/searchBarStore"

export type { TopicFeedHandlers } from "@carlnotes/core/hooks/useTopicFindingActions"
export { usePageTopicFeedHandlers } from "@carlnotes/core/hooks/useTopicFindingActions"
// preserve the provider's public contracts for its web consumers
export type { ResourceKind } from "@carlnotes/core/lib/topicFeed"

// the web adds only the current route's feed availability
type TopicFeedValue = TopicFeedState & { hasTopicFeed: boolean; registerReader: () => () => void }
const rootRoute = getRouteApi("__root__")
const TopicFeedContext = createContext<TopicFeedValue | null>(null)

/**
 * Owns the single topic feed instance and shares it with every descendant component.
 */
export function TopicFeedProvider({ children }: { children: ReactNode }) {
	return <TopicFeedContext.Provider value={useWebTopicFeedState()}>{children}</TopicFeedContext.Provider>
}

/**
 * Returns the shared topic feed context value, and throws if used outside the provider.
 */
export function useTopicFeed(): TopicFeedValue {
	const contextValue = useContext(TopicFeedContext)
	if (!contextValue) {
		throw new Error("useTopicFeed must be used inside a <TopicFeedProvider>")
	}
	return contextValue
}

/** Enables the feed while this component uses its data. Actions and filters can subscribe without a read. */
export function useTopicFeedReader(): TopicFeedValue {
	const feed = useTopicFeed()
	const { registerReader } = feed
	useEffect(() => registerReader(), [registerReader])
	return feed
}

/**
 * Returns the shared topic feed context value, or null outside the provider, such as in an MCP view.
 */
export function useOptionalTopicFeed(): TopicFeedValue | null {
	return useContext(TopicFeedContext)
}

/**
 * Returns the topic feed handlers, or null outside the provider, where a component takes its handlers as props.
 */
export function useTopicFeedActions(): TopicFeedHandlers | null {
	return useContext(TopicFeedContext)?.handlers ?? null
}

/**
 * Returns whether anyone is signed in, inside the provider or out of it.
 */
export function useIsSignedIn(): boolean {
	const { data: session } = authClient().useSession()
	return Boolean(session)
}

// supply session, loader hydration, and navigation to the universal hook
function useWebTopicFeedState(): TopicFeedValue {
	// read the web-only inputs
	const { data: session, isPending } = authClient().useSession()
	const userId = session?.user.id ?? null
	const hasSessionCookie = Boolean(rootRoute.useLoaderData())
	const isSessionKnown = !hasSessionCookie || !isPending
	const queryClient = useQueryClient()
	const [readerCount, setReaderCount] = useState(0)
	const registerReader = useCallback(() => {
		setReaderCount((count) => count + 1)
		return () => setReaderCount((count) => count - 1)
	}, [])

	// Topics links can come from a navigation menu or the page itself. Preload under the resolved account.
	useEffect(() => {
		if (!isSessionKnown) {
			return
		}
		const preload = (event: Event): void => {
			if (
				event.target instanceof Element &&
				event.target.closest('a[href="/topics"],a[href="/topics/"],[data-prefetch-topic-feed]')
			) {
				void queryClient.prefetchQuery(topicFeedQueryOptions(userId, userId ? { yours: 0, subscribed: 0 } : undefined))
			}
		}
		document.addEventListener("pointerover", preload)
		document.addEventListener("focusin", preload)
		document.addEventListener("touchstart", preload, { passive: true })
		return () => {
			document.removeEventListener("pointerover", preload)
			document.removeEventListener("focusin", preload)
			document.removeEventListener("touchstart", preload)
		}
	}, [queryClient, userId, isSessionKnown])
	const topicsMatch = useMatch({ from: "/_layout/topics/", shouldThrow: false })
	const loadedTopicFeed = topicsMatch?.loaderData
	const { pathname } = useLocation()
	// the Topics page's server-paged sections keep the kinds of topic the Filters menu keeps
	const searchResultKinds = useSearchBarResultKinds()
	const topicFeedState = useTopicFeedState({
		userId,
		isEnabled: readerCount > 0 && isSessionKnown,
		visitorInitialData: loadedTopicFeed ?? undefined,
		pages: {
			yours: Math.min(CARDS_PAGE_MAX, (topicsMatch?.search.yours ?? 1) - 1),
			subscribed: Math.min(CARDS_PAGE_MAX, (topicsMatch?.search.subscribed ?? 1) - 1),
			topicFeedKindsQuery: topicsMatch ? toTopicFeedKindsQuery(searchResultKinds) : undefined,
		},
	})
	const { resetFilters } = topicFeedState

	// clear filters when the pathname changes
	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the navigation reset trigger
	useEffect(() => {
		resetFilters()
	}, [pathname, resetFilters])
	const hasTopicFeed = pathname === "/topics" || pathname.startsWith("/topics/")
	return useMemo(
		() => ({ ...topicFeedState, hasTopicFeed, registerReader }),
		[topicFeedState, hasTopicFeed, registerReader],
	)
}
