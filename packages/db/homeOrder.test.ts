// home order tests: the statements the write and the release send
import { afterEach, describe, expect, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { releaseHomeOrder, releaseTopicHomeOrders, setHomeOrder } from "./homeOrder"
import { db } from "./index"
import { podcastEpisodes } from "./schema/podcast"
import { topicPosts } from "./schema/topicPosts"
import { topics } from "./schema/topics"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// every update also stamps updated_at, which takes a placeholder of its own
const UPDATED_AT = expect.any(String)

describe("the write", () => {
	test("a topic not yet featured is inserted at its position and the rows from there move down", async () => {
		// three topics are featured
		const sentQueries = stubConnectionPool(({ text }) =>
			text.startsWith("select")
				? [
						["topic-a", 1],
						["topic-b", 2],
						["topic-c", 3],
					]
				: [],
		)
		await db.transaction(async (transaction) => {
			await setHomeOrder({ table: topics, id: "topic-1", position: 2, transaction })
		})

		// the order is read and locked once, and one update writes the topic and the two topics below it
		expect(sentQueries).toHaveLength(3)
		expect(sentQueries[0]?.text).toContain("pg_advisory_xact_lock")
		expect(sentQueries[1]?.text).toContain('where "topics"."feature_order" is not null')
		expect(sentQueries[1]?.text).toContain("for no key update")
		expect(sentQueries[2]?.values).toEqual([UPDATED_AT, "topic-1", 2, "topic-b", 3, "topic-c", 4])
	})

	test("a position past the end appends", async () => {
		// one podcast episode is featured, and the fifth position is offered
		const sentQueries = stubConnectionPool(({ text }) => (text.startsWith("select") ? [["episode-a", 1]] : []))
		await db.transaction(async (transaction) => {
			await setHomeOrder({ table: podcastEpisodes, id: "episode-1", position: 5, transaction })
		})
		expect(sentQueries[2]?.values).toEqual([UPDATED_AT, "episode-1", 2])
	})

	test("position zero only releases", async () => {
		// the row holds the second of three positions
		const sentQueries = stubConnectionPool(({ text }) =>
			text.startsWith("select")
				? [
						["topic-a", 1],
						["topic-1", 2],
						["topic-b", 3],
					]
				: [],
		)
		await db.transaction(async (transaction) => {
			await setHomeOrder({ table: topics, id: "topic-1", position: 0, transaction })
		})

		// the row below moves up, and the released row has no position
		expect(sentQueries[2]?.values).toEqual([UPDATED_AT, "topic-b", 2, "topic-1", null])
	})
})

describe("the release", () => {
	test("a row with no order sends no write and reports none released", async () => {
		const sentQueries = stubConnectionPool(() => [[null]])
		expect(await releaseHomeOrder({ table: podcastEpisodes, id: "episode-1", handle: db })).toBe(false)
		expect(sentQueries).toHaveLength(1)
	})

	test("a featured row is cleared and the rows below it move up", async () => {
		const sentQueries = stubConnectionPool(() => [[3]])
		expect(await releaseHomeOrder({ table: podcastEpisodes, id: "episode-1", handle: db })).toBe(true)
		expect(sentQueries.map(({ text }) => text)).toEqual([
			'select "feature_order" from "episodes" where "episodes"."id" = $1',
			'update "episodes" set "feature_order" = $1, "updated_at" = $2 where "episodes"."id" in ($3)',
			expect.stringContaining("row_number() over ("),
		])
		expect(sentQueries[1]?.values).toEqual([null, UPDATED_AT, "episode-1"])
	})

	test("multiple Topics release their featured Topic Posts together, and a Topic with none reports none released", async () => {
		// Return one featured post per requested Topic.
		const sentQueries = stubConnectionPool(({ text }) => (text.startsWith("select") ? [["post-1"], ["post-2"]] : []))
		expect(await releaseTopicHomeOrders({ table: topicPosts, topicIds: ["topic-1", "topic-3"], handle: db })).toBe(true)

		// Clear both Topics in one update and close the gaps once.
		expect(sentQueries[0]?.values).toEqual(["topic-1", "topic-3"])
		expect(sentQueries.map(({ text }) => text)).toEqual([
			'select "id" from "topic_posts" where ("topic_posts"."topic_id" in ($1, $2) and "topic_posts"."home_order" is not null)',
			'update "topic_posts" set "home_order" = $1, "updated_at" = $2 where "topic_posts"."id" in ($3, $4)',
			expect.stringContaining("row_number() over ("),
		])
		expect(sentQueries[1]?.values).toEqual([null, UPDATED_AT, "post-1", "post-2"])

		// a topic with no featured post sends the one read
		const emptyQueries = stubConnectionPool(() => [])
		expect(await releaseTopicHomeOrders({ table: topicPosts, topicIds: ["topic-2"], handle: db })).toBe(false)
		expect(emptyQueries).toHaveLength(1)
		expect(emptyQueries[0]?.values).toEqual(["topic-2"])
	})
})
