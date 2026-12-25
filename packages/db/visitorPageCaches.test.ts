// visitor page copy tests: a shared read is stored and read back without a load, a gated or missing read is never
// stored, and a topic's clear leaves no copy of a page that shows it
import { afterEach, beforeEach, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "./redisClientStub"
import {
	clearVisitorPagesOfTopic,
	readVisitorPage,
	toVisitorHomePageKey,
	toVisitorPodcastEpisodePageKey,
	toVisitorProfilePageKey,
	toVisitorTeamPageKey,
	toVisitorTopicPageKey,
	toVisitorTopicPostPageKey,
} from "./visitorPageCaches"

// the fake Redis map each test starts with
let storedValueByKey: Map<string, string>

// a fresh Redis map before each test, and the real pool and client after it
beforeEach(() => {
	storedValueByKey = stubRedisClient()
})
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// the keys of the stored page copies
function toStoredPageKeys(): string[] {
	return [...storedValueByKey.keys()].filter((key) => key.startsWith("visitor-page:"))
}

test("a shared read is stored and read back without a second load", async () => {
	// the first read builds the page and stores it
	let loadCount = 0
	const load = async (): Promise<{ topicName: string }> => {
		loadCount += 1
		return { topicName: "Coffee" }
	}
	const key = toVisitorTopicPageKey("topic-1")
	expect(await readVisitorPage({ key, pageKind: "topic", load, isShared: () => true })).toEqual({ topicName: "Coffee" })
	expect(storedValueByKey.has(key)).toBe(true)

	// the second read is the copy
	expect(await readVisitorPage({ key, pageKind: "topic", load, isShared: () => true })).toEqual({ topicName: "Coffee" })
	expect(loadCount).toBe(1)
})

test("a gated or missing read is returned and never stored", async () => {
	const key = toVisitorTopicPageKey("topic-1")
	const gatedRead = await readVisitorPage({
		key,
		pageKind: "topic",
		load: async () => ({ topicGate: { topicName: "Coffee" } }),
		isShared: () => false,
	})
	expect(gatedRead).toEqual({ topicGate: { topicName: "Coffee" } })
	expect(storedValueByKey.has(key)).toBe(false)
})

test("every page's key is its own", () => {
	const keys = [
		toVisitorProfilePageKey("id-1"),
		toVisitorTeamPageKey("id-1"),
		toVisitorHomePageKey(),
		toVisitorTopicPageKey("id-1"),
		toVisitorPodcastEpisodePageKey({ topicId: "id-1", season: 2026, episodeNumber: 1 }),
		toVisitorTopicPostPageKey("id-1"),
	]
	expect(new Set(keys).size).toBe(keys.length)
	expect(keys.every((key) => key.startsWith("visitor-page:"))).toBe(true)
})

test("a topic's clear makes the copies of its podcast episodes' and posts' pages a miss and keeps another topic's", async () => {
	// a podcast episode page and a post page of the topic, and a post page of another topic, each counting its loads
	stubConnectionPool(() => [])
	const loadedKeys: string[] = []
	const readPage = (key: string, versionedTopicId: string): Promise<string> =>
		readVisitorPage({
			key,
			versionedTopicId,
			pageKind: "topicPost",
			load: async () => {
				loadedKeys.push(key)
				return "page"
			},
			isShared: () => true,
		})
	const podcastEpisodePageKey = toVisitorPodcastEpisodePageKey({ topicId: "topic-1", season: 2026, episodeNumber: 3 })
	const readPages = async (): Promise<void> => {
		await readPage(podcastEpisodePageKey, "topic-1")
		await readPage(toVisitorTopicPostPageKey("post-1"), "topic-1")
		await readPage(toVisitorTopicPostPageKey("post-2"), "topic-2")
	}

	// two rounds load each page once
	await readPages()
	await readPages()
	expect(loadedKeys).toHaveLength(3)

	// the clear makes the topic's two copies a miss, and the second round reads the new copies
	loadedKeys.length = 0
	await clearVisitorPagesOfTopic("topic-1")
	await readPages()
	await readPages()
	expect(loadedKeys).toEqual([podcastEpisodePageKey, toVisitorTopicPostPageKey("post-1")])
})

test("a topic's clear deletes its page and card lookups, and the profiles and teams that list it", async () => {
	// the topic's owner, its owning team, a sharing team, and the author of its published posts
	const sentQueries = stubConnectionPool(() => [["topic-1", "owner-1", "team-1", ["team-2"], ["author-1"]]])
	const clearedKeys = [
		"card-lookup:topic:topic-1",
		"card-lookup:topic:topic-1:recheck",
		toVisitorTopicPageKey("topic-1"),
		toVisitorProfilePageKey("owner-1"),
		toVisitorProfilePageKey("author-1"),
		toVisitorTeamPageKey("team-1"),
		toVisitorTeamPageKey("team-2"),
	]
	const keptKey = toVisitorTopicPageKey("topic-2")
	for (const key of [...clearedKeys, keptKey]) {
		storedValueByKey.set(key, "{}")
	}

	// one read finds the keys, and every copy that shows the topic goes
	await clearVisitorPagesOfTopic("topic-1")
	expect(sentQueries).toHaveLength(1)
	expect(clearedKeys.filter((key) => storedValueByKey.has(key))).toEqual([])
	expect(storedValueByKey.has(keptKey)).toBe(true)
})

test("a clear of several topics reads them in one statement", async () => {
	// two topics with an owner each, one listed twice
	const sentQueries = stubConnectionPool(() => [
		["topic-1", "owner-1", null, null, null],
		["topic-2", "owner-2", null, null, null],
	])
	for (const key of [
		toVisitorTopicPageKey("topic-1"),
		toVisitorTopicPageKey("topic-2"),
		toVisitorProfilePageKey("owner-2"),
	]) {
		storedValueByKey.set(key, "{}")
	}

	// one read, and both topics' copies go
	await clearVisitorPagesOfTopic("topic-1", "topic-2", "topic-1")
	expect(sentQueries).toHaveLength(1)
	expect(toStoredPageKeys()).toEqual([])
})

test("a topic that is gone clears its own page alone", async () => {
	stubConnectionPool(() => [])
	storedValueByKey.set(toVisitorTopicPageKey("topic-1"), "{}")
	storedValueByKey.set(toVisitorProfilePageKey("owner-1"), "{}")
	await clearVisitorPagesOfTopic("topic-1")
	expect(toStoredPageKeys()).toEqual([toVisitorProfilePageKey("owner-1")])
})
