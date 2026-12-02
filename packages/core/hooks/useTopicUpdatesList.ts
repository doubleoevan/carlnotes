import type { AnalyticsEventProperties, VisitAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import type { ProfileAudience } from "@carlnotes/contracts/profiles"
import {
	DEFAULT_TOPIC_UPDATES_WINDOW,
	TOPIC_UPDATES_PAGE_SIZE,
	type TopicUpdatesPlace,
	type TopicUpdatesResponse,
	type TopicUpdatesWindow,
} from "@carlnotes/contracts/topicUpdates"
import { useState } from "react"
import { type TopicUpdatesPageLoader, useTopicUpdates } from "./useTopicUpdates"

// whose news it is, or null for the signed-in user's own on the home, who reads it, and how the app sends a visit event
type UseTopicUpdatesListOptions = {
	profileUserId: string | null
	teamId?: string
	userId: string | null
	sessionCacheKey?: string
	// the first page of the first window's news, if it is already read, and that window, the week unless named
	firstPage?: TopicUpdatesResponse
	firstWindow?: TopicUpdatesWindow
	// an explicit visitor audience requests the public profile
	audience?: ProfileAudience
	// the read of a page in place of the api's
	loadTopicUpdatesPage?: TopicUpdatesPageLoader
	captureVisitEvent: (event: VisitAnalyticsEvent, properties: AnalyticsEventProperties) => void
}

// a news list's state: its place, the window, the page shown, the page's rows once read, and what the picker and the
// page buttons do
type TopicUpdatesList = {
	// where the list shows: the home, or a profile
	place: TopicUpdatesPlace
	window: TopicUpdatesWindow
	// the page shown, from one, and how many pages the window holds
	pageNumber: number
	pageCount: number
	topicUpdatesPage: TopicUpdatesResponse | undefined
	hasRecentUpdatesVideo: boolean
	hasFailed: boolean
	retry: () => void
	// whether the rows show under the heading, and the heading's press that opens and closes them
	isExpanded: boolean
	toggle: () => void
	selectWindow: (window: TopicUpdatesWindow) => void
	openPage: (pageNumber: number) => void
}

/**
 * Holds a news list: its window, which starts at the week unless another is named, its page, which starts at the
 * first, and whether its rows show, which they do at first. Choosing a window returns to the first page and opens a
 * closed list, and so does a change of the profile, Team, reader, or audience. Each choice reports its event with
 * the list's place and no text.
 */
export function useTopicUpdatesList({
	profileUserId,
	teamId,
	userId,
	sessionCacheKey,
	firstPage,
	firstWindow = DEFAULT_TOPIC_UPDATES_WINDOW,
	audience = "user",
	loadTopicUpdatesPage,
	captureVisitEvent,
}: UseTopicUpdatesListOptions): TopicUpdatesList {
	const [window, setWindow] = useState<TopicUpdatesWindow>(firstWindow)
	const [pageNumber, setPageNumber] = useState(1)
	const [isExpanded, setIsExpanded] = useState(true)

	// a different list or reader starts at the first page of an open list
	const scope = JSON.stringify([profileUserId, teamId, sessionCacheKey ?? userId, audience])
	const [previousScope, setPreviousScope] = useState(scope)
	if (scope !== previousScope) {
		setPreviousScope(scope)
		setPageNumber(1)
		setIsExpanded(true)
	}

	// the current page, read for the profile's audience
	const pageOptions = {
		teamId,
		profileUserId,
		userId,
		sessionCacheKey,
		window,
		page: pageNumber,
		audience,
		firstPage,
		firstWindow,
		loadTopicUpdatesPage,
	}
	const topicUpdatesQuery = useTopicUpdates(pageOptions)
	const topicUpdatesPage = topicUpdatesQuery.data

	// what the list's events report: where it shows, and whose profile
	const place: TopicUpdatesPlace = teamId ? "team" : profileUserId ? "profile" : "home"
	const eventProperties = { place, ...(profileUserId ? { profileUserId } : {}) }
	return {
		place,
		window,
		pageNumber,
		pageCount: Math.max(1, Math.ceil((topicUpdatesPage?.total ?? 0) / TOPIC_UPDATES_PAGE_SIZE)),
		topicUpdatesPage,
		hasRecentUpdatesVideo: topicUpdatesPage?.hasRecentUpdatesVideo === true,
		hasFailed: topicUpdatesQuery.isError,
		retry: () => void topicUpdatesQuery.refetch(),
		isExpanded,
		toggle: () => setIsExpanded((isOpen) => !isOpen),
		// a chosen window starts at its first page, and opens a list that was closed
		selectWindow: (selectedWindow) => {
			setWindow(selectedWindow)
			setPageNumber(1)
			setIsExpanded(true)
			captureVisitEvent("social_news_window_change", { ...eventProperties, window: selectedWindow })
		},
		openPage: (openedPageNumber) => {
			setPageNumber(openedPageNumber)
			captureVisitEvent("social_news_page_open", { ...eventProperties, page: openedPageNumber })
		},
	}
}
