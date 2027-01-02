// home topic route tests: a position the topic already holds changes nothing and keeps its home podcast episodes'
// featured items, and a new position moves the topic and clears the home's caches
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { ADMIN_USER_ACCESS_ROW, restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as feedCaches from "@carlnotes/db/topicFeedCaches"
import * as edgeCache from "../edgeCache"
import { homeRoute } from "../home/homeRoute"
import { toSignedInApp } from "../testSession"
import { homeOrderRoute } from "./homeOrder"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// stand in for the reads around a featured position: the public topic at the given position, a count of featured rows, and the
// admin's access row
function stubFeaturedTopic(homeOrder: number | null): {
	sentQueries: ReturnType<typeof stubConnectionPool>
	clearFeedCachesSpy: ReturnType<typeof spyOn>
} {
	const sentQueries = stubConnectionPool(({ text }) => {
		// Return each requested topic for the batch read.
		if (text.startsWith('select "id", "visibility" from "topics"')) {
			return [
				["first", "public"],
				["second", "public"],
			]
		}

		// the topic's visibility and position, then the reads of the write
		if (text.startsWith('select "visibility", "feature_order" from "topics"')) {
			return [["public", homeOrder]]
		}
		if (text.includes("count(*)")) {
			return [[3]]
		}

		// the position the write releases, then the admin's access row
		if (text.startsWith('select "feature_order" from "topics"')) {
			return [[homeOrder]]
		}
		return text.includes('from "users"') ? [ADMIN_USER_ACCESS_ROW] : []
	})

	// no cache is cleared and nothing is purged at the edge
	spyOn(edgeCache, "purgeHomeAtEdge").mockResolvedValue(undefined)
	return { sentQueries, clearFeedCachesSpy: spyOn(feedCaches, "clearSharedTopicFeedCaches").mockResolvedValue() }
}

// send a position for the topic as the admin
function sendTopicHomeOrder(position: number): Response | Promise<Response> {
	return toSignedInApp(homeOrderRoute, "admin-1").request("/topics/topic-1/home-order", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ position }),
	})
}

test("saving the position a topic already holds writes nothing and keeps its podcast episodes' featured items", async () => {
	const { sentQueries, clearFeedCachesSpy } = stubFeaturedTopic(2)
	expect((await sendTopicHomeOrder(2)).status).toBe(200)

	// no read of the topic's featured podcast episodes, no write, and no cache cleared
	expect(sentQueries.some(({ text }) => text.includes('"episodes"'))).toBe(false)
	expect(sentQueries.some(({ text }) => text.startsWith("update"))).toBe(false)
	expect(clearFeedCachesSpy).not.toHaveBeenCalled()
})

test("clearing a topic that holds no position writes nothing", async () => {
	const { sentQueries, clearFeedCachesSpy } = stubFeaturedTopic(null)
	expect((await sendTopicHomeOrder(0)).status).toBe(200)
	expect(sentQueries.some(({ text }) => text.startsWith("update"))).toBe(false)
	expect(clearFeedCachesSpy).not.toHaveBeenCalled()
})

test("a new position moves the topic and clears the home's caches", async () => {
	const { sentQueries, clearFeedCachesSpy } = stubFeaturedTopic(2)
	expect((await sendTopicHomeOrder(1)).status).toBe(200)

	// one update writes the topic's new position
	const orderWrites = sentQueries.filter(({ text }) => text.startsWith('update "topics" set "feature_order"'))
	expect(orderWrites.map(({ values }) => values.slice(1))).toEqual([["topic-1", 1]])
	expect(clearFeedCachesSpy).toHaveBeenCalledTimes(1)
})

test("only an admin can reorder Home and the batch clears shared caches once", async () => {
	// A visitor gets no writes.
	const { sentQueries, clearFeedCachesSpy } = stubFeaturedTopic(null)
	const request = {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			section: "topics",
			moves: [
				{ id: "first", position: 1 },
				{ id: "second", position: 2 },
			],
		}),
	}
	expect((await homeRoute.request("/home-order", request)).status).toBe(401)
	expect(sentQueries.some(({ text }) => text.startsWith("update"))).toBe(false)

	// Both moves apply under the admin's identity.
	const response = await toSignedInApp(homeRoute, "admin-1").request("/home-order", request)
	expect(response.status).toBe(200)
	expect(clearFeedCachesSpy).toHaveBeenCalledTimes(1)
})

test("apply an eligible prefix, keeping media on topics already in their requested position", async () => {
	// A moves down, which shifts B into the position its move requests.
	const queries = stubConnectionPool(({ text }) => {
		if (text.includes('from "users"')) {
			return [ADMIN_USER_ACCESS_ROW]
		}
		if (text.startsWith('select "id", "visibility"')) {
			return [
				["a", "public"],
				["b", "public"],
				["hidden", "private"],
			]
		}

		// Lock the original order once.
		return text.includes('from "topics"') && text.includes("for no key update")
			? [
					["a", 1],
					["b", 2],
				]
			: []
	})
	spyOn(edgeCache, "purgeHomeAtEdge").mockResolvedValue(undefined)
	const clear = spyOn(feedCaches, "clearSharedTopicFeedCaches").mockResolvedValue()
	const response = await toSignedInApp(homeRoute, "admin-1").request("/home-order", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			section: "topics",
			moves: [
				{ id: "a", position: 2 },
				{ id: "b", position: 1 },
				{ id: "hidden", position: 0 },
				{ id: "a", position: 1 },
			],
		}),
	})

	// Reject the private topic, preserving the earlier move and the single cache purge.
	expect(response.status).toBe(409)
	expect(queries.filter((query) => query.text.includes("for no key update"))).toHaveLength(1)
	expect(queries.filter((query) => query.text.startsWith('update "topics"'))).toHaveLength(1)

	// Leave the second topic and its media in place.
	const releases = queries.filter((query) => query.text.includes('from "episodes"'))
	expect(releases.length).toBeGreaterThan(0)
	for (const release of releases) {
		expect(release.values).toEqual(["a"])
	}
	expect(clear).toHaveBeenCalledTimes(1)
})

test.each(["posts", "films", "podcasts"])(
	"allow a clear on a hidden %s row before the first missing item",
	async (section) => {
		// Model the same item as a draft post, an unpublished episode or an unfinished film.
		const queries = stubConnectionPool(({ text }) => {
			if (text.includes('from "users"')) {
				return [ADMIN_USER_ACCESS_ROW]
			}

			// Keep the hidden row in the result so a zero can clear it.
			if (text.includes("left join")) {
				return section === "films" ? [["item", "item", "failed", "draft", null]] : [["item", null, null]]
			}
			return text.includes("for no key update") ? [["item", 1]] : []
		})

		// Stop on the next missing id after the clear has taken effect.
		spyOn(edgeCache, "purgeHomeAtEdge").mockResolvedValue(undefined)
		const clear = spyOn(feedCaches, "clearSharedTopicFeedCaches").mockResolvedValue()
		const response = await toSignedInApp(homeRoute, "admin-1").request("/home-order", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				section,
				moves: [
					{ id: "item", position: 0 },
					{ id: "missing", position: 1 },
				],
			}),
		})

		// Check the unfeatured state and the single purge.
		expect(response.status).toBe(404)
		expect(queries.find((query) => query.text.startsWith("update"))?.values).toEqual(
			expect.arrayContaining(["item", null]),
		)
		expect(clear).toHaveBeenCalledTimes(1)
	},
)

test("a batch of film moves writes each film and clears shared caches once", async () => {
	// a ready film of a public topic for every move, and the admin's access row
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.startsWith('select "topic_videos"."id"')) {
			return [
				["film-1", "episode-1", "ready", "published", "topic-1"],
				["film-2", "episode-2", "ready", "published", "topic-1"],
			]
		}
		return text.includes('from "users"') ? [ADMIN_USER_ACCESS_ROW] : []
	})
	spyOn(edgeCache, "purgeHomeAtEdge").mockResolvedValue(undefined)
	const clearFeedCachesSpy = spyOn(feedCaches, "clearSharedTopicFeedCaches").mockResolvedValue()

	// both moves in one batch, as the admin
	const homeOrderResponse = await toSignedInApp(homeRoute, "admin-1").request("/home-order", {
		method: "PATCH",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			section: "films",
			moves: [
				{ id: "episode-1", position: 1 },
				{ id: "episode-2", position: 2 },
			],
		}),
	})

	// each film takes its position, and the shared caches are cleared after the batch alone
	expect(homeOrderResponse.status).toBe(200)
	expect(
		sentQueries.some(({ text }) => text.startsWith('update "topic_videos" set "home_order" = moved.position')),
	).toBe(true)
	expect(clearFeedCachesSpy).toHaveBeenCalledTimes(1)
})
