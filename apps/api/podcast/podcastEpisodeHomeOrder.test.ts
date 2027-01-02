// the home podcast episodes' order: position 0 clears any podcast episode, a hidden topic's or a draft's included,
// another position features a published podcast episode of a public shown topic, and the home's caches are cleared
// unless the caller defers it
import type { Database } from "bun:sqlite"
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import {
	ADMIN_USER_ACCESS_ROW,
	restoreConnectionPool,
	stubConnectionPool,
	toSqliteRows,
} from "@carlnotes/db/connectionPoolStub"
import { toSignedInApp } from "../testSession"
import * as topicHomeOrder from "../topic/homeOrder"
import { toHomeOrderById, toHomeOrderDatabase, toHomeOrderRows } from "../topic/homeOrderTestDatabase"
import {
	podcastEpisodeHomeOrderRoute,
	setPodcastEpisodeHomeOrder,
	toHomePodcastEpisodes,
} from "./podcastEpisodeHomeOrder"

// the 409 the route answers for a podcast episode that may not be featured
const NOT_FEATURABLE_ERROR = "only a published episode of a public topic can be featured on the home page"

// three featured podcast episodes and one that is not featured
const FEATURED_HOME_ORDERS = { "episode-1": 1, "episode-2": 2, "episode-3": 3, "episode-4": null }

// the podcast episodes' table and the column that holds their home order
const PODCAST_EPISODE_HOME_ORDER_TABLE = { tableName: "episodes", columnName: "feature_order" }

// keep the home's caches out of the tests
let clearHomeCachesSpy: ReturnType<typeof spyOn>
beforeEach(() => {
	clearHomeCachesSpy = spyOn(topicHomeOrder, "clearHomeCaches").mockResolvedValue(undefined)
})

// put the connection pool and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// what the stubbed reads return: the podcast episode's status, or no podcast episode, and whether its topic is public
// and shown
type StubPodcastEpisodeOptions = { status?: string; isMissing?: boolean; isTopicShown?: boolean }

// stand in for the reads around a featured position, with the home orders held in an in-memory database
function stubPodcastEpisode({
	status = "published",
	isMissing = false,
	isTopicShown = true,
}: StubPodcastEpisodeOptions = {}): Database {
	const homeOrderDatabase = toHomeOrderDatabase({
		...PODCAST_EPISODE_HOME_ORDER_TABLE,
		homeOrderById: FEATURED_HOME_ORDERS,
	})
	stubConnectionPool((sentQuery) => {
		// the admin's access row
		if (sentQuery.text.includes('from "users"')) {
			return [ADMIN_USER_ACCESS_ROW]
		}

		// the podcast episode's status and topic, and the topic if it is public and shown
		if (sentQuery.text.startsWith('select "status", "topic_id" from "episodes"')) {
			return isMissing ? [] : [[status, "topic-1"]]
		}
		if (sentQuery.text.startsWith('select "id" from "topics"')) {
			return isTopicShown ? [["topic-1"]] : []
		}

		// the home's list, with each featured row's columns, then every home order read and write
		if (sentQuery.text.includes('inner join "topics"')) {
			const featuredRows = toSqliteRows(homeOrderDatabase, {
				text: "select id, feature_order from episodes where feature_order is not null order by feature_order",
				values: [],
			})
			return featuredRows.map(([id, homeOrder]) => [id, String(id), 1, 1, "topic-1", "Home espresso", homeOrder])
		}
		return toHomeOrderRows(homeOrderDatabase, sentQuery)
	})
	return homeOrderDatabase
}

// send a position for the second podcast episode as the admin
function sendPodcastEpisodeHomeOrder({
	podcastEpisodeId = "episode-2",
	position,
}: {
	podcastEpisodeId?: string
	position: number
}): Response | Promise<Response> {
	return toSignedInApp(podcastEpisodeHomeOrderRoute, "admin-1").request(
		`/podcast-episodes/${podcastEpisodeId}/home-order`,
		{ method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ position }) },
	)
}

test("position 0 clears a featured podcast episode whose topic is hidden, and the rows below it move up", async () => {
	const homeOrderDatabase = stubPodcastEpisode({ isTopicShown: false })
	const homeOrderResponse = await sendPodcastEpisodeHomeOrder({ position: 0 })
	expect(homeOrderResponse.status).toBe(200)
	expect(await homeOrderResponse.json()).toEqual({ ok: true })

	// the podcast episode holds no position, the one below it moves up, and the home's list leaves it out
	expect(toHomeOrderById({ homeOrderDatabase, ...PODCAST_EPISODE_HOME_ORDER_TABLE })).toEqual({
		"episode-1": 1,
		"episode-2": null,
		"episode-3": 2,
		"episode-4": null,
	})
	const { homePodcastEpisodes } = await toHomePodcastEpisodes(null, true)
	expect(homePodcastEpisodes?.map((homePodcastEpisode) => homePodcastEpisode.id)).toEqual(["episode-1", "episode-3"])
})

test("another position on a hidden topic's podcast episode is a conflict and changes nothing", async () => {
	const homeOrderDatabase = stubPodcastEpisode({ isTopicShown: false })
	const homeOrderResponse = await sendPodcastEpisodeHomeOrder({ position: 1 })
	expect(homeOrderResponse.status).toBe(409)
	expect(await homeOrderResponse.json()).toEqual({ error: NOT_FEATURABLE_ERROR })
	expect(toHomeOrderById({ homeOrderDatabase, ...PODCAST_EPISODE_HOME_ORDER_TABLE })).toEqual(FEATURED_HOME_ORDERS)
})

test("position 0 clears a draft podcast episode", async () => {
	const homeOrderDatabase = stubPodcastEpisode({ status: "draft" })
	expect((await sendPodcastEpisodeHomeOrder({ position: 0 })).status).toBe(200)
	expect(toHomeOrderById({ homeOrderDatabase, ...PODCAST_EPISODE_HOME_ORDER_TABLE })["episode-2"]).toBeNull()
})

test("position 1 on a draft podcast episode is a conflict and changes nothing", async () => {
	const homeOrderDatabase = stubPodcastEpisode({ status: "draft" })
	const homeOrderResponse = await sendPodcastEpisodeHomeOrder({ podcastEpisodeId: "episode-4", position: 1 })
	expect(homeOrderResponse.status).toBe(409)
	expect(await homeOrderResponse.json()).toEqual({ error: NOT_FEATURABLE_ERROR })
	expect(toHomeOrderById({ homeOrderDatabase, ...PODCAST_EPISODE_HOME_ORDER_TABLE })).toEqual(FEATURED_HOME_ORDERS)
})

test("a published podcast episode of a public shown topic is inserted at its position or appended past the end", async () => {
	// position 2 pushes the podcast episode that held it, and everything below, down one
	const insertDatabase = stubPodcastEpisode()
	expect((await sendPodcastEpisodeHomeOrder({ podcastEpisodeId: "episode-4", position: 2 })).status).toBe(200)
	expect(toHomeOrderById({ homeOrderDatabase: insertDatabase, ...PODCAST_EPISODE_HOME_ORDER_TABLE })).toEqual({
		"episode-1": 1,
		"episode-2": 3,
		"episode-3": 4,
		"episode-4": 2,
	})

	// a position past the end appends
	const appendDatabase = stubPodcastEpisode()
	expect((await sendPodcastEpisodeHomeOrder({ podcastEpisodeId: "episode-4", position: 9 })).status).toBe(200)
	expect(toHomeOrderById({ homeOrderDatabase: appendDatabase, ...PODCAST_EPISODE_HOME_ORDER_TABLE })["episode-4"]).toBe(
		4,
	)
})

test("an unknown podcast episode is not found", async () => {
	stubPodcastEpisode({ isMissing: true })
	expect((await sendPodcastEpisodeHomeOrder({ podcastEpisodeId: "episode-9", position: 0 })).status).toBe(404)
})

test("the setter clears the home's caches once, unless the caller defers it", async () => {
	stubPodcastEpisode()
	await setPodcastEpisodeHomeOrder({ podcastEpisodeId: "episode-4", position: 1, shouldDeferCacheClear: true })
	expect(clearHomeCachesSpy).not.toHaveBeenCalled()
	await setPodcastEpisodeHomeOrder({ podcastEpisodeId: "episode-4", position: 2 })
	expect(clearHomeCachesSpy).toHaveBeenCalledTimes(1)
})
