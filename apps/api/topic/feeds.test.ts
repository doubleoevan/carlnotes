// feed tests for the rate-eligibility rule that the batched feed uses, and for the topic section ids that every
// replica shares through Redis
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { TopicKind, Visibility } from "@carlnotes/contracts/enums"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { clearSharedTopicFeedCaches, clearVisitorTopicCaches, toTopicFeedXmlKey } from "@carlnotes/db/topicFeedCaches"
import { toVisitorHomePageKey, toVisitorTopicPageKey } from "@carlnotes/db/visitorPageCaches"
import * as edgePurge from "@carlnotes/server/edgePurge"
import { canRateInFeed, readPublicSectionTopicIds, readVisitorTopicFeeds } from "./feeds"

// put the pool and the Redis client back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// a topic with just the fields canRateInFeed needs
function toFeedTopic({
	ownerId,
	visibility,
	topicKind = "topic",
}: {
	ownerId: string
	visibility: Visibility
	topicKind?: TopicKind
}): Parameters<typeof canRateInFeed>[0] {
	return { id: "t1", ownerId, visibility, topicKind }
}

// the feed's data about the user. by default the user has no role on the topic, no subscription, and is no admin
function toUserFeedData({
	isSubscribed = false,
	isMember = false,
	isAdmin = false,
} = {}): Parameters<typeof canRateInFeed>[2] {
	return {
		subscribedTopicIdSet: new Set(isSubscribed ? ["t1"] : []),
		memberTopicIdSet: new Set(isMember ? ["t1"] : []),
		isAdmin,
	}
}

// the owner can always rate their own topic, whatever its visibility or the subscriber set is
test("canRateInFeed lets the owner rate their own topic", () => {
	expect(canRateInFeed(toFeedTopic({ ownerId: "u1", visibility: "private" }), "u1", toUserFeedData())).toBe(true)
	expect(canRateInFeed(toFeedTopic({ ownerId: "u1", visibility: "public" }), "u1", toUserFeedData())).toBe(true)
})

// a non-owner can rate a public or invite topic only when the batched set marks them a subscriber
test("canRateInFeed lets a subscriber rate a public or invite topic", () => {
	// a subscription puts the topic id in the set
	expect(
		canRateInFeed(
			toFeedTopic({ ownerId: "owner", visibility: "public" }),
			"u2",
			toUserFeedData({ isSubscribed: true }),
		),
	).toBe(true)
	expect(
		canRateInFeed(
			toFeedTopic({ ownerId: "owner", visibility: "invite" }),
			"u2",
			toUserFeedData({ isSubscribed: true }),
		),
	).toBe(true)
	// not subscribed: the set does not contain the topic id
	expect(canRateInFeed(toFeedTopic({ ownerId: "owner", visibility: "public" }), "u2", toUserFeedData())).toBe(false)
})

// a team member rates their team's topics like an owner, private ones included
test("canRateInFeed lets a team member rate a team topic of any visibility", () => {
	expect(
		canRateInFeed(toFeedTopic({ ownerId: "owner", visibility: "private" }), "u2", toUserFeedData({ isMember: true })),
	).toBe(true)
	expect(
		canRateInFeed(toFeedTopic({ ownerId: "owner", visibility: "public" }), "u2", toUserFeedData({ isMember: true })),
	).toBe(true)
})

// a private topic is only allowed to be rated by the owner, and a signed-out visitor is never allowed to rate
test("canRateInFeed rejects a private topic and a signed-out visitor", () => {
	// even if the subscriber set somehow has a user, a private topic cannot be rated without a role
	expect(
		canRateInFeed(
			toFeedTopic({ ownerId: "owner", visibility: "private" }),
			"u2",
			toUserFeedData({ isSubscribed: true }),
		),
	).toBe(false)
	// a signed-out visitor can be neither an owner, a member, nor a subscriber
	expect(
		canRateInFeed(toFeedTopic({ ownerId: "owner", visibility: "public" }), null, toUserFeedData({ isMember: true })),
	).toBe(false)
})

// one shared thumbs-down hides a finding for every reader, so only an admin may rate on the Releases Topic
test("canRateInFeed lets only an admin rate the Releases Topic", () => {
	const releasesTopic = toFeedTopic({ ownerId: "owner", visibility: "public", topicKind: "releases" })
	expect(canRateInFeed(releasesTopic, "owner", toUserFeedData())).toBe(false)
	expect(canRateInFeed(releasesTopic, "u2", toUserFeedData({ isSubscribed: true, isMember: true }))).toBe(false)
	expect(canRateInFeed(releasesTopic, "u2", toUserFeedData({ isAdmin: true }))).toBe(true)

	// an admin rates no other Topic without a role or a subscription
	expect(
		canRateInFeed(toFeedTopic({ ownerId: "owner", visibility: "public" }), "u2", toUserFeedData({ isAdmin: true })),
	).toBe(false)
})

// two replicas share one Redis key, so the second reads the first's order without a query, and a home order change
// deletes the key so both read the new order
test("two replicas read the same section order after a home order change", async () => {
	// one Redis for both replicas, and a database whose home order flips after the change
	stubRedisClient()
	let homeTopicIdRows = [["t1"], ["t2"]]
	const sentQueries = stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('"topics"."feature_order" is not null') ? homeTopicIdRows : [["t3"]],
	)

	// the first replica loads the order from the database, and the second reads it from Redis
	const firstReplicaOrder = await readPublicSectionTopicIds()
	const secondReplicaOrder = await readPublicSectionTopicIds()
	expect(firstReplicaOrder).toEqual({ homeIds: ["t1", "t2"], popularIds: ["t3"] })
	expect(secondReplicaOrder).toEqual(firstReplicaOrder)
	expect(sentQueries).toHaveLength(2)

	// the popular read is limited
	const popularQuery = sentQueries.find(({ text }) => text.includes('"topics"."feature_order" is null'))
	expect(popularQuery?.text).toContain("limit")
	expect(popularQuery?.values).toContain(50)

	// a home order change deletes the key, so the next read on either replica loads the new order and the other shares it
	homeTopicIdRows = [["t2"], ["t1"]]
	await clearSharedTopicFeedCaches()
	const secondReplicaNewOrder = await readPublicSectionTopicIds()
	const firstReplicaNewOrder = await readPublicSectionTopicIds()
	expect(secondReplicaNewOrder).toEqual({ homeIds: ["t2", "t1"], popularIds: ["t3"] })
	expect(firstReplicaNewOrder).toEqual(secondReplicaNewOrder)
	expect(sentQueries).toHaveLength(4)
})

// the visitors' feed is built once per view per half minute, and a listing change clears both views with the section
// order
test("the visitors' feed is built once per view and cleared with the section order", async () => {
	// one Redis and a database with nothing in it
	stubRedisClient()
	const sentQueries = stubConnectionPool(() => [])

	// the first read builds the feed, and the second reads the copy
	await readVisitorTopicFeeds(false)
	const buildQueryCount = sentQueries.length
	await readVisitorTopicFeeds(false)
	expect(buildQueryCount).toBeGreaterThan(0)
	expect(sentQueries).toHaveLength(buildQueryCount)

	// the other view is its own copy, and a clearing rebuilds the first
	await readVisitorTopicFeeds(true)
	const bothViewsQueryCount = sentQueries.length
	expect(bothViewsQueryCount).toBeGreaterThan(buildQueryCount)
	await clearSharedTopicFeedCaches()
	await readVisitorTopicFeeds(false)
	expect(sentQueries.length).toBeGreaterThan(bothViewsQueryCount)
})

// a change always drops the topic's page copy and its RSS feed, and drops the visitors' feeds only if the topic was or
// is public or the change released its home order
test("clearVisitorTopicCaches drops the page copy and RSS feed always and the feeds only for a public or home topic", async () => {
	// one Redis holding a topic's page copy, its RSS feed, and the feed views
	const storedValueByKey = stubRedisClient()
	stubConnectionPool(() => [])
	const fillCopies = async (): Promise<void> => {
		storedValueByKey.set(toVisitorTopicPageKey("t1"), "{}")
		storedValueByKey.set(toTopicFeedXmlKey("t1"), '"<rss />"')
		await readVisitorTopicFeeds(false)
	}
	const hasFeedCopy = (): boolean => [...storedValueByKey.keys()].some((key) => key.startsWith("visitor-topic-feed"))

	// a change to a topic that stays private keeps the feed copy
	await fillCopies()
	const storedKeyCount = storedValueByKey.size
	await clearVisitorTopicCaches({ topicId: "t1", visibility: "private" })
	expect(storedValueByKey.has(toVisitorTopicPageKey("t1"))).toBe(false)
	expect(storedValueByKey.has(toTopicFeedXmlKey("t1"))).toBe(false)
	// two copies go and the topic's new page version is stored
	expect(storedValueByKey.size).toBe(storedKeyCount - 1)

	// a change to a public topic, a topic made public, a topic made private, and a released home order each drop the
	// feed copies too
	for (const clearVisitorTopicCachesOptions of [
		{ topicId: "t1", visibility: "public" },
		{ topicId: "t1", visibility: "public", previousVisibility: "invite" },
		{ topicId: "t1", visibility: "private", previousVisibility: "public" },
		{ topicId: "t1", visibility: "invite", isHomeOrderReleased: true },
	] as const) {
		await fillCopies()
		await clearVisitorTopicCaches(clearVisitorTopicCachesOptions)
		expect(storedValueByKey.has(toVisitorTopicPageKey("t1"))).toBe(false)
		expect(hasFeedCopy()).toBe(false)
	}
})

test("clearVisitorTopicCaches keeps the home copy for a public topic's plain edit and drops it once the topic leaves", async () => {
	const storedValueByKey = stubRedisClient()
	stubConnectionPool(() => [])

	// a public topic's edit leaves the home copy to its own minute
	storedValueByKey.set(toVisitorHomePageKey(), "{}")
	await clearVisitorTopicCaches({ topicId: "t1", visibility: "public" })
	expect(storedValueByKey.has(toVisitorHomePageKey())).toBe(true)

	// a public topic made private drops it
	await clearVisitorTopicCaches({ topicId: "t1", visibility: "private", previousVisibility: "public" })
	expect(storedValueByKey.has(toVisitorHomePageKey())).toBe(false)
})

// a topic made private, or deleted, leaves the edge in one purge: its page tag, its owner's profile, and, for a public
// topic, its image files and the home
test("clearVisitorTopicCaches purges a topic made private in one call with its owner's profile and the home", async () => {
	stubRedisClient()
	stubConnectionPool(() => [])
	const purgeSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	await clearVisitorTopicCaches({
		topicId: "t1",
		ownerId: "owner-1",
		visibility: "private",
		previousVisibility: "public",
	})

	// one purge names every tag, and a change that keeps the topic as it was purges no page tag
	expect(purgeSpy).toHaveBeenCalledTimes(1)
	expect(new Set(purgeSpy.mock.calls[0])).toEqual(new Set(["topic:t1", "profile:owner-1", "topic-image:t1", "home"]))
	purgeSpy.mockClear()
	await clearVisitorTopicCaches({ topicId: "t1", ownerId: "owner-1", visibility: "public" })
	expect(purgeSpy.mock.calls.flat()).not.toContain("topic:t1")
	mock.restore()
})

// a deleted topic also leaves its posts' authors' profiles and the pages of the teams that held it at the edge
test("clearVisitorTopicCaches purges a deleted topic's authors' profiles and teams' pages", async () => {
	stubRedisClient()
	const purgeSpy = spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue()
	await clearVisitorTopicCaches({
		topicId: "t1",
		ownerId: "owner-1",
		visibility: "invite",
		isDeleted: true,
		visitorPagesOfTopic: { pageKeys: [], profileUserIds: ["owner-1", "author-1"], teamIds: ["team-1"] },
	})
	expect(new Set(purgeSpy.mock.calls[0])).toEqual(
		new Set(["topic:t1", "profile:owner-1", "profile:author-1", "team:team-1"]),
	)
	mock.restore()
})
