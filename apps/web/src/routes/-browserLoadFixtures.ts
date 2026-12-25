// Local browser tests use eligible conversations and a ready film without creating an account or counting a real play.
import type { HomeResponse } from "@carlnotes/contracts/home"
import type { PageHead } from "@carlnotes/contracts/pageHead"
import { HOME_VIEWER_HEADER, toHomeViewerKey } from "@carlnotes/contracts/pageReadRequests"
import type { PodcastEpisodePageResponse } from "@carlnotes/contracts/podcastEpisodePage"
import { toPodcastEpisodeFixture } from "@carlnotes/contracts/podcastEpisodeTestFixtures"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import { toTestTopicFeedResponse } from "@carlnotes/contracts/topicFeedTestFixtures"
import { toTopicImageUrls } from "@carlnotes/contracts/topicImages"
import { EMPTY_HOME } from "@carlnotes/core/lib/homeFaces"
import type { Route } from "playwright-core"

export const USER_ID = "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c"
export const PROFILE_HEAD = {
	title: "carl — CarlNotes",
	cardTitle: "carl — CarlNotes",
	description: "carl on CarlNotes. 1 public topic, 2 followers.",
	canonicalUrl: `https://carlnotes.com/profiles/${USER_ID}`,
	cardUrl: `https://carlnotes.com/profiles/${USER_ID}`,
	imageUrl: `https://carlnotes.com/api/profiles/${USER_ID}/preview.png`,
	feedUrl: null,
	isIndexed: true,
	jsonLd: null,
} satisfies PageHead
export const PROFILE = {
	userId: USER_ID,
	username: "carl",
	avatarSource: "initials",
	avatarVersion: null,
	joinedAt: "2026-07-01T00:00:00.000Z",
	subscriberCount: 2,
	includesNonPublicTopics: false,
	isBlocked: false,
	topics: [],
	teams: [],
	profileTopics: [],
	pinnedTopicCount: 0,
	profileTopicPodcastEpisodeVideos: [],
	pinnedTopicPodcastEpisodeVideoCount: 0,
	profilePodcastEpisodes: [],
	profileTopicPosts: [],
	pinnedTopicPostCount: 0,
	pinnedPodcastEpisodeCount: 0,
} satisfies ProfileResponse

export const EPISODE_PATH = "/topics/topic-1/robots/episodes/2026/7"
const episode = toPodcastEpisodeFixture({
	pagePath: EPISODE_PATH,
	audioUrl: "/api/episodes/episode-1/audio.mp3",
	hasVideo: true,
	video: {
		videoUrl: "/api/episodes/episode-1/video.mp4",
		captionsUrl: "/api/episodes/episode-1/captions.vtt",
		posterUrl: null,
	},
})
export const card = {
	podcastEpisode: episode,
	topic: { id: "topic-1", name: "Test topic", path: "/topics/topic-1/robots", image: null },
	reactionCount: 0,
}
// Four distinct images make the boundary between the eager row and the next card observable.
export function homeWithCardImages(kind: "topic" | "podcast" | "topicPost" | "yourTopics"): HomeResponse {
	const topics = Array.from({ length: 4 }, (_, index) => ({
		...card.topic,
		id: `topic-${index}`,
		image: toTopicImageUrls(`topic-${index}`, "test"),
		tags: [],
		owner: null,
		teamLink: null,
		reactionCount: 0,
		latestPodcastEpisode: null,
	}))
	// build the topic section
	if (kind === "topic") {
		return { ...EMPTY_HOME, homeTopics: topics }
	}
	// supply the user's topics
	if (kind === "yourTopics") {
		return { ...EMPTY_HOME, yourTopics: { topics, totalCount: topics.length } }
	}
	// build the podcast section
	if (kind === "podcast") {
		return {
			...EMPTY_HOME,
			homePodcastEpisodes: topics.map((topic) => ({
				...card,
				topic,
				podcastEpisode: { ...episode, id: topic.id, image: topic.image },
			})),
		}
	}
	return {
		...EMPTY_HOME,
		homeTopicPosts: topics.map((topic) => ({
			id: topic.id,
			topicId: topic.id,
			topicName: topic.name,
			title: topic.name,
			path: "/post",
			image: topic.image,
			author: { userId: USER_ID, username: "carl", avatarVersion: null, avatarSource: "initials" },
			publishedAt: null,
			wordCount: 1,
			summary: null,
			reactionCount: 0,
		})),
	}
}

export const session = {
	session: { id: "qa-session", userId: "qa-reader", expiresAt: "2040-01-01T00:00:00Z" },
	user: {
		id: "qa-reader",
		username: "qa-reader",
		name: "QA reader",
		email: "reader@example.invalid",
		emailVerified: true,
		role: "user",
		createdAt: "2026-01-01",
		updatedAt: "2026-01-01",
	},
}
export const data: Record<string, unknown> = {
	[`/api/profiles/${USER_ID}/page`]: { head: PROFILE_HEAD, profile: PROFILE, news: null, userState: null },
	"/api/badges": { chat: { count: 0 }, topicInvites: [], notes: { badges: [] }, mentions: { commentMentions: [] } },
	"/api/rooms": { rooms: [], nextCursor: null },
	"/api/teams": { teams: [], sentInvites: [], receivedInvites: [] },
	"/api/topic-feed": toTestTopicFeedResponse(),
	"/api/home": { ...EMPTY_HOME, homePodcastEpisodes: [card], homeTopicPodcastEpisodeVideos: [card] },
	"/api/updates/recap": { recap: null },
	"/api/home/topic-updates": { newsEvents: [], podcastEpisodes: [], total: 0, cursor: "qa" },
	"/api/chat/new-topic": {
		chatTurns: [],
		canChat: true,
		isSignupRequired: false,
		isBudgetExhausted: false,
		isVoiceChatConfigured: false,
		keptAttachments: [],
		canEditTopic: true,
		isFirstTopic: true,
		isSuggestedReplyOn: true,
	},
	"/api/media/storage-origin": { origin: "https://storage.example.invalid" },
	"/api/episodes/episode-1": episode,
	"/api/topics/topic-1/episodes/2026/7/page": {
		head: PROFILE_HEAD,
		topicGate: null,
		podcastEpisodePage: {
			podcastEpisode: episode,
			topic: {
				id: "topic-1",
				name: "Robots",
				prompt: "",
				owner: null,
				visibility: "public",
				teamLink: null,
				team: null,
				roomTeams: [],
				isTopicOwner: false,
			},
			topicFindings: [],
			canRate: false,
			canRemovePodcastEpisode: false,
			canEditPodcastEpisode: false,
			podcastEpisodeImageOrigin: null,
			podcastEpisodeImagePrompt: null,
			imageRegenerationQuota: null,
			homeOrder: null,
			homePodcastEpisodes: null,
			transcript: [],
			topicPodcastEpisodes: [],
			relatedPodcastEpisodes: [],
		} satisfies PodcastEpisodePageResponse,
	},
}

// Exercise the shipped components with the same API shapes and isolate all browser writes.
export async function serveFixture(
	route: Route,
	reads: string[],
	writes: string[],
	getSession: () => Promise<typeof session | null>,
	authenticatedUserId: string | null,
): Promise<unknown> {
	// block requests to other origins
	const url = new URL(route.request().url())
	if (url.origin !== new URL(Bun.env.BROWSER_LOAD_TEST_ORIGIN ?? "").origin) {
		return route.abort()
	}
	// let ordinary page assets load
	if (!url.pathname.startsWith("/api/")) {
		return route.continue()
	}
	// record every API request and track non-GET requests separately
	reads.push(url.pathname)
	if (route.request().method() !== "GET") {
		writes.push(url.pathname)
	}
	// choose the session or fixture response
	const isSession = url.pathname === "/api/auth/get-session"
	const payload = isSession ? await getSession() : (data[url.pathname] ?? {})
	await route.fulfill({
		headers: {
			[HOME_VIEWER_HEADER]: toHomeViewerKey(authenticatedUserId),
		},
		json: payload,
	})
}
