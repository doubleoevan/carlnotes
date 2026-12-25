import type { RecentUpdatesVideoQuery, RecentUpdatesVideoResponse } from "@carlnotes/contracts/recentUpdatesVideo"
import type { RecentUpdatesVideoRequest } from "../components/RecentUpdatesVideoPlayer"
// the pages of a news list in the web and mobile stories

import type { PodcastEpisode } from "@carlnotes/contracts/podcast"
import { toTestTopicFinding } from "@carlnotes/contracts/topicFeedTestFixtures"
import { type NewsEvent, TOPIC_UPDATES_PAGE_SIZE, type TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { PODCAST_STORY_EPISODE, PODCAST_STORY_FILM_EPISODE } from "./podcastEpisodeStories"
import { STORY_TOPIC_IMAGE } from "./storyFixtures"

// how many rows the story's week holds, enough for seven pages
const STORY_ROW_COUNT = 32

// a recap that needs scrolling even on the wide card
export const LONG_TOPIC_UPDATES_RECAP =
	"The same bag of coffee tasted like peaches in one kitchen and burnt toast in another. Two readers traded recipes, then tried swapping just the water. The softer water brought the peaches back. Meanwhile, the grinder discussion took a turn when someone posted a slow-motion film of a single bean passing through the burrs. Watch the last few seconds for the chip that bounces right back out."

// when the story's newest row happened
const STORY_NEWEST_AT = Date.parse("2026-11-09T12:00:00Z")

// the Topic every story row belongs to
const STORY_TOPIC = { topicId: "topic-espresso", topicName: "Home espresso" }

// what a row says of nobody and nothing, which each kind's row fills in
const STORY_ROW_DEFAULTS = {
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
const STORY_KIND_ROWS: Omit<NewsEvent, "id" | "occurredAt" | "topicId" | "topicName" | "image">[] = [
	{
		...STORY_ROW_DEFAULTS,
		kind: "podcastEpisode",
		path: "/topics/topic-espresso/home-espresso/episodes/2026/4",
		podcastEpisodeId: PODCAST_STORY_EPISODE.id,
		listenerCount: 14,
		title: "Grinders, scales, and the pour",
	},
	{
		...STORY_ROW_DEFAULTS,
		kind: "comment",
		path: "/topics/topic-espresso/home-espresso?comment=comment-1",
		actor: { userId: "user-roastfan", username: "RoastFan" },
		text: "https://example.com/burrs says flat burrs win, and I am not sure it holds for light roasts",
	},
	{
		...STORY_ROW_DEFAULTS,
		kind: "reaction",
		path: "/topics/topic-espresso/home-espresso?comment=comment-2",
		reactionCount: 12,
		commentAuthor: { userId: "user-evan", username: "Evan" },
	},
	{
		...STORY_ROW_DEFAULTS,
		kind: "finding",
		path: "/topics/topic-espresso/home-espresso?finding=coffee-0",
		findingId: PODCAST_STORY_EPISODE.chapters[0]?.findingId ?? null,
		title: "Why pressure profiling changes espresso",
		findingDetails: {
			finding: toTestTopicFinding({ findingId: "coffee-0", title: "Why pressure profiling changes espresso" }),
			topic: {
				id: STORY_TOPIC.topicId,
				name: STORY_TOPIC.topicName,
				prompt: "Home espresso",
				image: STORY_TOPIC_IMAGE,
				visibility: "public",
				canRate: false,
				canBookmark: false,
			},
		},
	},
	{
		...STORY_ROW_DEFAULTS,
		kind: "topicPost",
		path: "/topics/topic-espresso/home-espresso/posts/post-1/why-i-weigh-every-shot",
		topicPostId: "post-1",
		actor: { userId: "user-evan", username: "Evan" },
		title: "Why I weigh every shot",
	},
]

// the week's oldest row, a teammate's move of every Scan, which reads the same in every time zone. it closes the week
// so the five kinds above keep their pages
const STORY_SCHEDULE_CHANGE_ROW: (typeof STORY_KIND_ROWS)[number] = {
	...STORY_ROW_DEFAULTS,
	kind: "scheduleChange",
	path: "/calendar",
	actor: { userId: "user-maria", username: "maria" },
	scheduleChange: {
		kind: "moveAll",
		movedTo: "2026-11-09T22:00:00.000Z",
		scheduledSlotDate: null,
		scheduleSentence: "Daily at 2:00 PM PT",
	},
}

// the week's rows, each an hour older than the one before it. a Finding's row has no image, so its kind's icon shows
const STORY_NEWS_EVENTS: NewsEvent[] = Array.from({ length: STORY_ROW_COUNT }, (_, i) => {
	const kindRow =
		i === STORY_ROW_COUNT - 1
			? STORY_SCHEDULE_CHANGE_ROW
			: (STORY_KIND_ROWS[i % STORY_KIND_ROWS.length] as (typeof STORY_KIND_ROWS)[number])
	return {
		...kindRow,
		...STORY_TOPIC,
		image: kindRow.kind === "finding" ? null : STORY_TOPIC_IMAGE,
		id: `story-row-${i}`,
		occurredAt: new Date(STORY_NEWEST_AT - i * 60 * 60_000).toISOString(),
	}
})

/**
 * Returns one page of the story's week of 32 rows, with the episode its Podcast Episode and Finding rows play, which
 * is the story's episode unless one with a film is given.
 */
export function toTopicUpdatesStoryPage(
	pageNumber: number,
	podcastEpisode: PodcastEpisode = PODCAST_STORY_EPISODE,
): TopicUpdatesResponse {
	const pageStart = (pageNumber - 1) * TOPIC_UPDATES_PAGE_SIZE
	return {
		newsEvents: STORY_NEWS_EVENTS.slice(pageStart, pageStart + TOPIC_UPDATES_PAGE_SIZE),
		podcastEpisodes: [podcastEpisode],
		total: STORY_ROW_COUNT,
		cursor: "story-cursor",
	}
}

/**
 * A window with no News Event.
 */
export const EMPTY_TOPIC_UPDATES_STORY_PAGE: TopicUpdatesResponse = {
	newsEvents: [],
	podcastEpisodes: [],
	total: 0,
	cursor: "story-cursor",
}

// the selected week qualifies for the same recent updates video on a profile and a Team page
export const TOPIC_UPDATES_STORY_PAGE_WITH_VIDEO: TopicUpdatesResponse = {
	...toTopicUpdatesStoryPage(1, PODCAST_STORY_FILM_EPISODE),
	hasRecentUpdatesVideo: true,
	recentUpdatesVideoAnchor: "story-window",
}

// A short film already shipped with Nightshift supplies the real media for these player stories.
export function toRecentUpdatesVideoStoryRequest(
	state: "ready" | "cold" | "clipsOnly" | "empty" | "pending" | "failed" | "durationLimit",
): RecentUpdatesVideoRequest {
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
	// model the selected response state
	const read =
		state === "cold"
			? new Promise<RecentUpdatesVideoResponse>((resolve) => setTimeout(() => resolve(response), 2500))
			: state === "pending"
				? new Promise<RecentUpdatesVideoResponse>(() => {})
				: state === "failed"
					? Promise.reject<RecentUpdatesVideoResponse>(new Error("Story read failed"))
					: Promise.resolve(response)
	// handle a rejected read before returning the story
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
export function prepareRecentUpdatesVideoStory(
	query: RecentUpdatesVideoQuery,
	userId: string | null,
): RecentUpdatesVideoRequest {
	return { ...toRecentUpdatesVideoStoryRequest("cold"), query, userId }
}
