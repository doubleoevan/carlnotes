import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toTopicPodcastFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import type { ScanSourceResults } from "@carlnotes/contracts/scanSourceResults"
import { toTestTopicFinding, toTestTopicResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import type { TopicResponse } from "@carlnotes/contracts/topics"
import { useTablePage } from "@carlnotes/core/hooks/useTablePage"
import { VOICE_CHAT_CONFIGURATION_QUERY_KEY } from "@carlnotes/core/hooks/useTopicScanNotePlayback"
import { PODCAST_STORY_FILM_EPISODE, PODCAST_STORY_FILM_TOPIC } from "@carlnotes/core/lib/podcastEpisodeStories"
import { SKILL_STORY_MEMORIES } from "@carlnotes/core/lib/skillTopicStories"
import { TOPIC_POST_CARD_STORY, TOPIC_POST_DRAFT_CARD_STORY } from "@carlnotes/core/lib/topicPostStories"
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { type ReactNode, useState } from "react"

// published metadata exercises the player and episode card without streaming media
export const STORY_PODCAST_EPISODE: PodcastEpisode = {
	id: "episode-1",
	title: "Better beans, better mornings",
	description: null,
	season: 2026,
	episodeNumber: 1,
	durationSeconds: 600,
	publishedAt: "2026-10-25T12:00:00Z",
	pagePath: "/topics/coffee/episodes/2026/1",
	chapterCount: 4,
	image: null,
	topicId: "topic-1",
	topicVisibility: "public",
	status: "published",
	audioUrl: null,
	coverUrl: null,
	smallCoverUrl: null,
	chapters: Array.from({ length: 4 }, (_, i) => ({
		position: i,
		title: `Coffee chapter ${i + 1}`,
		findingId: `coffee-${i}`,
		sourceUrl: "https://example.com",
		rating: null,
		faviconPath: null,
		startSeconds: i * 100,
		endSeconds: (i + 1) * 100,
	})),
	progressSeconds: 0,
	isCompleted: false,
	isVoiceChatConfigured: false,
}

// a complete page with its owner, history, and related topics
export const STORY_TOPIC_PAGE = toTestTopicResponse({
	owner: { userId: "coffee-reader", username: "CoffeeReader", avatarSource: null, avatarVersion: null },
	findings: Array.from({ length: 8 }, (_, i) =>
		toTestTopicFinding({ findingId: `coffee-${i}`, title: `Coffee finding ${i + 1}` }),
	),
	latestPodcastEpisode: STORY_PODCAST_EPISODE,
	scanSummary: "Small changes to water temperature and grind size make a better cup.",
	podcast: toTopicPodcastFixture({ latestSeasonPodcastEpisodes: { podcastEpisodes: [STORY_PODCAST_EPISODE] } }),
	scans: [
		{
			id: "scan-1",
			status: "succeeded",
			startedAt: "2026-10-25T12:00:00Z",
			finishedAt: "2026-10-25T12:03:00Z",
			stoppedAt: null,
			foundCount: 42,
			keptCount: 8,
			filteredCount: 34,
			costDollars: 0.12,
			error: null,
			podcastEpisode: null,
		},
	],
	relatedTopics: [
		{ id: "coffee", name: "Coffee for two", latestPodcastEpisode: STORY_PODCAST_EPISODE },
		{ id: "tea", name: "Tea for two", latestPodcastEpisode: null },
	],
})

// a season of seven films, newest first
const STORY_FILMS = Array.from({ length: 7 }, (_, index) => ({
	...PODCAST_STORY_FILM_EPISODE,
	id: `story-season-film-${index}`,
	episodeNumber: 7 - index,
	title: `${PODCAST_STORY_FILM_EPISODE.title} ${7 - index}`,
}))

// the complete page with every section: the film section with eight film cards, and its Topic Posts
export const STORY_FILM_TOPIC_PAGE = {
	...STORY_TOPIC_PAGE,
	latestPodcastEpisode: STORY_FILMS[0] ?? PODCAST_STORY_FILM_EPISODE,
	podcast: STORY_TOPIC_PAGE.podcast
		? {
				...STORY_TOPIC_PAGE.podcast,
				latestSeasonPodcastEpisodes: { podcastEpisodes: STORY_FILMS },
				topicPodcastEpisodeVideoSection: { podcastEpisode: STORY_FILMS[0] ?? PODCAST_STORY_FILM_EPISODE },
			}
		: null,
	topicPodcastEpisodeVideoCards: PODCAST_STORY_FILM_TOPIC.topicPodcastEpisodeVideoCards,
	topicPosts: { topicPosts: [TOPIC_POST_DRAFT_CARD_STORY, TOPIC_POST_CARD_STORY], canPublish: true },
}

/**
 * Supplies inert note responses for native page stories without an account request.
 */
export function TopicPageStoryProvider({
	children,
	topic = STORY_TOPIC_PAGE,
}: {
	children: ReactNode
	topic?: TopicResponse
}) {
	const { query: notesTable } = useTablePage(undefined, "updated")
	const [queryClient] = useState(() => {
		// prefill only the story's own transient queries
		const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
		client.setQueryData(VOICE_CHAT_CONFIGURATION_QUERY_KEY, false)
		client.setQueryData(["topic-counts", topic.id], { viewerCount: 2, subscriberCount: 0 })
		client.setQueryData(["mobile-notes", undefined, "topic", topic.id, notesTable], {
			pageName: topic.name,
			creatableVisibilities: ["private", "public"],
			notes: [],
		})
		if (topic.packageSkill) {
			client.setQueryData(["topic-journal", null, topic.id, 1], { ...SKILL_STORY_MEMORIES, pageNumber: 1 })
		}
		client.setQueryData(["mobile-scan-note", undefined, "scan-1"], {
			scanSummary: "Carl kept eight useful findings from forty-two resources.",
			sourceResults: STORY_SCAN_SOURCE_RESULTS,
		})
		client.setQueryData(["mobile-podcast-season", undefined, topic.id, 2025], {
			podcastEpisodes: [
				{ ...STORY_PODCAST_EPISODE, id: "previous-season-episode", season: 2025, title: "Last year's coffee" },
			],
		})
		return client
	})
	// Keep the Notebook sheet inside the story's local query provider.
	return (
		<QueryClientProvider client={queryClient}>
			<BottomSheetModalProvider>{children}</BottomSheetModalProvider>
		</QueryClientProvider>
	)
}

// source outcomes cover read, kept, fallback, and failure in native diary stories
export const STORY_SCAN_SOURCE_RESULTS: ScanSourceResults = {
	earlierKeptCount: 0,
	earlierFoundCount: 0,
	sources: [
		{
			sourceId: "web",
			sourceKind: "search",
			label: "web search",
			foundCount: 45,
			keptCount: 10,
			costDollars: 0.035,
			durationMs: 4600,
			status: "ok",
		},
		{
			sourceId: "rss",
			sourceKind: "rss",
			label: "simonwillison.net",
			foundCount: 30,
			keptCount: 0,
			costDollars: 0,
			durationMs: 1200,
			status: "ok",
		},
		{
			sourceId: "reddit",
			sourceKind: "reddit",
			label: "r/startups",
			foundCount: 10,
			keptCount: 0,
			costDollars: 0,
			durationMs: 6400,
			status: "fallback",
			fallbackMode: "reddit-rss",
		},
		{
			sourceId: "youtube",
			sourceKind: "youtube",
			label: "@aiDotEngineer",
			foundCount: 0,
			keptCount: 0,
			costDollars: 0,
			durationMs: 2400,
			status: "failed",
			reason: "The playlist could not be read.",
		},
	],
}
