// home route tests: the home's and the week's Topic Posts come from one read of their cards, each list in its ids'
// order, the four Topic Video and podcast episode lists come from one read of theirs, ids cached before the week's posts
// were read give an empty list, and a user's own topics stay under the featured-only switch and an admin block
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import type { HomeResponse, PodcastEpisodeCard } from "@carlnotes/contracts/home"
import type { TopicPostCard } from "@carlnotes/contracts/topicPosts"
import type { TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { restoreConnectionPool, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import * as dailySpendCutoffs from "@carlnotes/db/dailySpendCutoffs"
import { DEFAULT_SPEND_CONTROL_SETTINGS } from "@carlnotes/db/dailySpendCutoffTestFixtures"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as topicUpdatesCaches from "../news/topicUpdatesCaches"
import { toSignedInApp } from "../testSession"
import * as homeCardIds from "./homeCardIds"
import { homeRoute } from "./homeRoute"
import * as topicCards from "./topicCards"

// each test reads the home through a Redis of its own, so no test reads another's copy of the visitors' home
beforeEach(() => {
	stubRedisClient()
})

// put the spies, the connection pool, and the Redis client back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
	restoreRedisClient()
})

// stand in for the cached ids and the card reads: no topic or podcast episode card, and each Topic Post id as a card
function stubHomeReads(homeTopicPostIds: string[], newestTopicPostIds?: string[]): ReturnType<typeof spyOn> {
	// the cached ids, with the two Topic Post lists
	spyOn(homeCardIds, "loadHomeCardIds").mockResolvedValue({
		homeTopicIds: [],
		homePodcastEpisodeIds: [],
		newestPodcastEpisodeIds: [],
		homeTopicPostIds,
		newestTopicPostIds,
	})

	// the card reads. a deleted post has no card
	return spyOn(topicCards, "loadHomeCards").mockImplementation(async ({ topicPostIds }) => ({
		homeTopics: [],
		yourTopicCards: [],
		podcastEpisodeCards: [],
		topicPostCards: topicPostIds
			.filter((topicPostId) => topicPostId !== "post-deleted")
			.map((id) => ({ id }) as TopicPostCard),
	}))
}

// a visitor's home payload
async function loadVisitorHome(): Promise<Record<string, { id: string }[] | null>> {
	const response = await homeRoute.request("/home")
	expect(response.status).toBe(200)
	return (await response.json()) as Record<string, { id: string }[] | null>
}

test("a featured post that is new this week shows in both lists, from one read of the cards", async () => {
	const loadTopicPostCardsSpy = stubHomeReads(
		["post-featured", "post-a"],
		["post-new", "post-featured", "post-deleted"],
	)
	const home = await loadVisitorHome()

	// each list in its ids' order, with no card for the deleted post
	expect(home.homeTopicPosts?.map(({ id }) => id)).toEqual(["post-featured", "post-a"])
	expect(home.newestTopicPosts?.map(({ id }) => id)).toEqual(["post-new", "post-featured"])

	// one read, each id once
	expect(loadTopicPostCardsSpy).toHaveBeenCalledTimes(1)
	expect(loadTopicPostCardsSpy.mock.calls[0]?.[0].topicPostIds).toEqual([
		"post-featured",
		"post-a",
		"post-new",
		"post-deleted",
	])
})

test("the four film and podcast episode lists come from one read of their cards, each in its ids' order", async () => {
	// a podcast episode in three lists, one gone since the ids were cached, and no Topic Post
	stubHomeReads([], [])
	spyOn(homeCardIds, "loadHomeCardIds").mockResolvedValue({
		homeTopicIds: [],
		homeTopicVideoPodcastEpisodeIds: ["episode-b", "episode-a"],
		newestTopicVideoPodcastEpisodeIds: ["episode-a"],
		homePodcastEpisodeIds: ["episode-a", "episode-gone", "episode-c"],
		newestPodcastEpisodeIds: ["episode-c", "episode-b"],
		homeTopicPostIds: [],
		newestTopicPostIds: [],
	})
	const loadPodcastEpisodeCardsSpy = spyOn(topicCards, "loadHomeCards").mockImplementation(
		async ({ podcastEpisodeIds }) => ({
			homeTopics: [],
			yourTopicCards: [],
			podcastEpisodeCards: podcastEpisodeIds
				.filter((podcastEpisodeId) => podcastEpisodeId !== "episode-gone")
				.map((id) => ({ podcastEpisode: { id } }) as PodcastEpisodeCard),
			topicPostCards: [],
		}),
	)
	const response = await homeRoute.request("/home")
	const home = (await response.json()) as Record<string, { podcastEpisode: { id: string } }[]>
	const toPodcastEpisodeIds = (listName: string): string[] | undefined =>
		home[listName]?.map(({ podcastEpisode }) => podcastEpisode.id)

	// each list in its ids' order, with no card for the podcast episode that is gone
	expect(toPodcastEpisodeIds("homeTopicPodcastEpisodeVideos")).toEqual(["episode-b", "episode-a"])
	expect(toPodcastEpisodeIds("newestTopicPodcastEpisodeVideos")).toEqual(["episode-a"])
	expect(toPodcastEpisodeIds("homePodcastEpisodes")).toEqual(["episode-a", "episode-c"])
	expect(toPodcastEpisodeIds("newestPodcastEpisodes")).toEqual(["episode-c", "episode-b"])

	// one read, each id once
	expect(loadPodcastEpisodeCardsSpy).toHaveBeenCalledTimes(1)
	expect(loadPodcastEpisodeCardsSpy.mock.calls[0]?.[0].podcastEpisodeIds).toEqual([
		"episode-b",
		"episode-a",
		"episode-gone",
		"episode-c",
	])
})

test("a week with no new post, and ids cached before the week's posts were read, give an empty list", async () => {
	stubHomeReads(["post-a"], [])
	expect((await loadVisitorHome()).newestTopicPosts).toEqual([])

	// ids with no list of the week's posts
	stubHomeReads(["post-a"])
	const home = await loadVisitorHome()
	expect(home.newestTopicPosts).toEqual([])
	expect(home.homeTopicPosts?.map(({ id }) => id)).toEqual(["post-a"])
})

test("a user's Your topics stays as it is with the featured-only switch on and the user under an admin block", async () => {
	// the switch on, an empty cache, and a blocked user who owns one unfeatured topic
	spyOn(dailySpendCutoffs, "loadSpendControlSettings").mockResolvedValue({
		...DEFAULT_SPEND_CONTROL_SETTINGS,
		isHomeFeaturedOnly: true,
	})
	stubRedisClient()
	const ownTopicRow = toTableRow(topics, { id: "topic-own", ownerId: "user-1", name: "Agents", tags: [] })
	const sentQueries = stubConnectionPool(({ text }) => {
		// the user's access row, under an admin block
		if (text.includes('"admin_blocked_at" from "users"')) {
			return [["user", "free", null, null, new Date("2026-11-13T00:00:00Z")]]
		}

		// the page of the user's topics, and their count
		if (text.includes('order by "topics"."owner_id" = ')) {
			return [ownTopicRow]
		}
		return text.startsWith('select count(*) from "topics" where ') && text.includes('"topics"."owner_id" = ')
			? [[1]]
			: []
	})
	// the user's home
	const response = await toSignedInApp(homeRoute, "user-1").request("/home")
	const home = (await response.json()) as HomeResponse

	// the card sections hold their featured rows alone, which this database has none of
	expect(sentQueries.filter(({ text }) => text.includes('"topics"."feature_order" is not null'))).toHaveLength(1)
	expect(home.homeTopics).toEqual([])

	// the page of the user's topics and their count are read with no home order filter and no admin block filter
	const yourTopicsReads = sentQueries.filter(
		({ text }) => /"topics"\."owner_id" = \$\d+ or/.test(text) && text.includes('from "topics" where'),
	)
	expect(yourTopicsReads).toHaveLength(2)
	for (const { text } of yourTopicsReads) {
		expect(text).not.toContain('"topics"."feature_order" is not null')
		expect(text).not.toContain('"admin_blocked_at"')
	}

	// the user's own unfeatured topic is listed
	expect(home.yourTopics?.totalCount).toBe(1)
	expect(home.yourTopics?.topics.map(({ id }) => id)).toEqual(["topic-own"])
})

test("a Your topics page reads and counts only the kinds that its request names", async () => {
	stubRedisClient()
	const sentQueries = stubConnectionPool(({ text }) => {
		// the user's access row
		if (text.includes('"admin_blocked_at" from "users"')) {
			return [["user", "free", null, null, null]]
		}
		// no topics, and a count of none
		return text.startsWith('select count(*) from "topics" where ') ? [[0]] : []
	})

	// the page and count reads of one request, each with how many times it names a condition
	const readYourTopicsConditionCounts = async (query: string, conditionPattern: RegExp): Promise<number[]> => {
		sentQueries.length = 0
		const response = await toSignedInApp(homeRoute, "user-1").request(`/home/your-topics?page=0${query}`)
		expect(response.status).toBe(200)
		return sentQueries
			.filter(({ text }) => /"topics"\."owner_id" = \$\d+ or/.test(text))
			.map(({ text }) => text.split(conditionPattern).length - 1)
	}

	// the page and its count each add the condition of the named kinds to what a page of every kind reads
	for (const [topicFeedKindsQuery, conditionPattern] of [
		["inspections", /"topics"\."topic_kind" in \(\$\d+\)/],
		["topics,skills", /"topics"\."topic_kind" in \(\$\d+, \$\d+\)/],
	] as const) {
		const everyKindConditionCounts = await readYourTopicsConditionCounts("", conditionPattern)
		expect(everyKindConditionCounts).toHaveLength(2)
		expect(await readYourTopicsConditionCounts(`&topicKind=${topicFeedKindsQuery}`, conditionPattern)).toEqual(
			everyKindConditionCounts.map((conditionCount) => conditionCount + 1),
		)
	}
})

// a signed-in home asks for its first news page in the same read, and leaves it out if it names no window
test("a signed-in home holds the user's first news page of the window it names, and none if it names none", async () => {
	stubRedisClient()
	stubConnectionPool()
	const news = { newsEvents: [], podcastEpisodes: [], total: 0, cursor: "home-news" } satisfies TopicUpdatesResponse
	const readCachedTopicUpdatesSpy = spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(news)

	// the window the home names, read as the user's own news
	const homeWithNews = (await (
		await toSignedInApp(homeRoute, "user-1").request("/home?newsWindow=day")
	).json()) as HomeResponse
	expect(homeWithNews.news).toEqual(news)
	expect(homeWithNews.homeTopicUpdates).toEqual(news)
	expect(readCachedTopicUpdatesSpy.mock.calls[0]?.[0]).toEqual({
		place: "home",
		profileUserId: "user-1",
		userId: "user-1",
		window: "day",
		page: 1,
	})

	// no window, no news read
	const homeWithoutNews = (await (await toSignedInApp(homeRoute, "user-1").request("/home")).json()) as HomeResponse
	expect(homeWithoutNews.news).toBeUndefined()
	expect(readCachedTopicUpdatesSpy).toHaveBeenCalledTimes(1)
})
