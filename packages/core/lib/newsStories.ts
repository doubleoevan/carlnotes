import type { RecentUpdatesVideoQuery, RecentUpdatesVideoResponse } from "@carlnotes/contracts/recentUpdatesVideo"
import type { RecentUpdatesVideoPress } from "../components/RecentUpdatesVideoPlayer"
// the pages of a news list in the web and mobile stories

import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toTestTopicFinding } from "@carlnotes/contracts/topicFeedTestFixtures"
import { NEWS_PAGE_SIZE, type NewsEvent, type TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { PODCAST_STORY_EPISODE, PODCAST_STORY_FILM_EPISODE } from "./podcastEpisodeStories"
import { STORY_TOPIC_IMAGE } from "./storyFixtures"

// how many rows the story's week holds, enough for seven pages
const NEWS_STORY_ROW_COUNT = 32

// when the story's newest row happened
const NEWS_STORY_NEWEST_AT = Date.parse("2026-11-09T12:00:00Z")

// the Topic every story row belongs to
const NEWS_STORY_TOPIC = { topicId: "topic-espresso", topicName: "Home espresso" }

// what a row says of nobody and nothing, which each kind's row fills in
const NEWS_STORY_ROW_DEFAULTS = {
	findingId: null,
	podcastEpisodeId: null,
	topicPostId: null,
	listenerCount: null,
	actor: null,
	title: null,
	text: null,
	reactionType: null,
	reactionCount: null,
	commentAuthor: null,
}

// one row of each kind, which the story's week repeats. the Podcast Episode's row plays the story's episode, and the
// Finding's row is the one its first chapter narrates
const NEWS_STORY_KIND_ROWS: Omit<NewsEvent, "id" | "occurredAt" | "topicId" | "topicName" | "image">[] = [
	{
		...NEWS_STORY_ROW_DEFAULTS,
		kind: "podcastEpisode",
		path: "/topics/topic-espresso/home-espresso/episodes/2026/4",
		podcastEpisodeId: PODCAST_STORY_EPISODE.id,
		listenerCount: 14,
		title: "Grinders, scales, and the pour",
	},
	{
		...NEWS_STORY_ROW_DEFAULTS,
		kind: "comment",
		path: "/topics/topic-espresso/home-espresso?comment=comment-1",
		actor: { userId: "user-roastfan", username: "RoastFan" },
		text: "https://example.com/burrs says flat burrs win, and I am not sure it holds for light roasts",
	},
	{
		...NEWS_STORY_ROW_DEFAULTS,
		kind: "reaction",
		path: "/topics/topic-espresso/home-espresso?comment=comment-2",
		reactionCount: 12,
		commentAuthor: { userId: "user-evan", username: "Evan" },
	},
	{
		...NEWS_STORY_ROW_DEFAULTS,
		kind: "finding",
		path: "/topics/topic-espresso/home-espresso?finding=coffee-0",
		findingId: PODCAST_STORY_EPISODE.chapters[0]?.findingId ?? null,
		title: "Why pressure profiling changes espresso",
		findingDetails: {
			finding: toTestTopicFinding({ findingId: "coffee-0", title: "Why pressure profiling changes espresso" }),
			topic: {
				id: NEWS_STORY_TOPIC.topicId,
				name: NEWS_STORY_TOPIC.topicName,
				prompt: "Home espresso",
				image: STORY_TOPIC_IMAGE,
				visibility: "public",
				canRate: false,
				canBookmark: false,
			},
		},
	},
	{
		...NEWS_STORY_ROW_DEFAULTS,
		kind: "topicPost",
		path: "/topics/topic-espresso/home-espresso/posts/post-1/why-i-weigh-every-shot",
		topicPostId: "post-1",
		actor: { userId: "user-evan", username: "Evan" },
		title: "Why I weigh every shot",
	},
]

// the week's rows, each an hour older than the one before it. a Finding's row has no image, so its kind's icon shows
const NEWS_STORY_EVENTS: NewsEvent[] = Array.from({ length: NEWS_STORY_ROW_COUNT }, (_, i) => {
	const kindRow = NEWS_STORY_KIND_ROWS[i % NEWS_STORY_KIND_ROWS.length] as (typeof NEWS_STORY_KIND_ROWS)[number]
	return {
		...kindRow,
		...NEWS_STORY_TOPIC,
		image: kindRow.kind === "finding" ? null : STORY_TOPIC_IMAGE,
		id: `story-row-${i}`,
		occurredAt: new Date(NEWS_STORY_NEWEST_AT - i * 60 * 60_000).toISOString(),
	}
})

/**
 * Returns one page of the story's week of 32 rows, with the episode its Podcast Episode and Finding rows play, which
 * is the story's episode unless one with a film is given.
 */
export function toNewsStoryPage(
	pageNumber: number,
	podcastEpisode: PodcastEpisode = PODCAST_STORY_EPISODE,
): TopicUpdatesResponse {
	const pageStart = (pageNumber - 1) * NEWS_PAGE_SIZE
	return {
		newsEvents: NEWS_STORY_EVENTS.slice(pageStart, pageStart + NEWS_PAGE_SIZE),
		podcastEpisodes: [podcastEpisode],
		total: NEWS_STORY_ROW_COUNT,
		cursor: "story-cursor",
	}
}

/**
 * A window with no News Event.
 */
export const EMPTY_NEWS_STORY: TopicUpdatesResponse = {
	newsEvents: [],
	podcastEpisodes: [],
	total: 0,
	cursor: "story-cursor",
}

// the selected week qualifies for the same reel on a profile and a Team page
export const TOPIC_UPDATES_REEL_STORY_PAGE: TopicUpdatesResponse = {
	...toNewsStoryPage(1, PODCAST_STORY_FILM_EPISODE),
	hasRecentUpdatesVideo: true,
	recentUpdatesVideoAnchor: "story-window",
}

// A short film already shipped with Nightshift supplies the real media for these player stories.
export function toReelStoryPress(
	state: "ready" | "cold" | "clipsOnly" | "empty" | "pending" | "failed" | "durationLimit",
): RecentUpdatesVideoPress {
	const chapter = {
		topicId: "coffee",
		topicName: "Coffee",
		chapterId: "story-chapter",
		sourceUrl: "https://example.com/coffee-harvest",
		episodeNumber: 5,
		pagePath: "/topics/coffee/coffee/episodes/1/5",
		title: "The coffee harvest",
		episodeTitle: "Coffee at harvest time",
		teamLink: { teamId: "story-team", name: "Coffee Crew", avatarVersion: null },
		findingId: "story-finding",
		podcastEpisodeId: "story-episode",
		position: 0,
		publishedAt: "2026-11-01T12:00:00Z",
		filmRevision: "story",
		startSeconds: 1,
		endSeconds: 3,
	}
	const bookend = { url: "/stories/topic-video.mp4", durationSeconds: 2, text: "Welcome to Brews News." }
	const hasSpeech = state === "ready" || state === "cold"
	const response: RecentUpdatesVideoResponse = {
		status: hasSpeech ? "ready" : state === "empty" ? "empty" : "clipsOnly",
		intro: hasSpeech ? bookend : null,
		outro: hasSpeech ? { ...bookend, text: "Thanks for watching." } : null,
		chapters:
			state === "empty"
				? []
				: state === "durationLimit"
					? [
							chapter,
							{ ...chapter, chapterId: "story-next", title: "The next harvest", findingId: "next", endSeconds: 610 },
						]
					: [chapter],
	}
	const read =
		state === "cold"
			? new Promise<RecentUpdatesVideoResponse>((resolve) => setTimeout(() => resolve(response), 2500))
			: state === "pending"
				? new Promise<RecentUpdatesVideoResponse>(() => {})
				: state === "failed"
					? Promise.reject<RecentUpdatesVideoResponse>(new Error("Story read failed"))
					: Promise.resolve(response)
	void read.catch(() => {})
	return {
		query: { place: "team", targetId: "story-team", audience: "user", window: "week", anchor: "story-window" },
		userId: null,
		controller: new AbortController(),
		fixtureMediaPath: (path) =>
			path.includes("hosts.png")
				? "/podcast-cover-recording.jpg"
				: path.includes("captions")
					? "/stories/topic-video.vtt"
					: "/stories/topic-video.mp4",
		read,
	}
}

/** Starts the same Team header interaction with bundled Nightshift media. */
export function prepareTopicUpdatesStoryReel(
	query: RecentUpdatesVideoQuery,
	userId: string | null,
): RecentUpdatesVideoPress {
	return { ...toReelStoryPress("cold"), query, userId }
}
