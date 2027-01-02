// profile order tests: an owner features inside their own topics, podcast episodes, and films, up to the limit, and an
// author inside their own Topic Posts, with the same limit, each batch with one lock, one read and one update, and a topic that leaves
// the public set and a removed podcast episode release their featured items in a fixed number of statements
import { afterEach, describe, expect, test } from "bun:test"
import type { FeaturedOrderBatch } from "@carlnotes/contracts/topicPayloads"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "./connectionPoolStub"
import { type FeaturedOrderMove, toMovedOrder } from "./featuredOrder"
import { db } from "./index"
import {
	releaseTopicPostProfileOrder,
	releaseTopicProfileOrders,
	releaseTopicVideoProfileOrders,
	setProfileOrders,
} from "./profileOrder"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// every update also stamps updated_at, which takes a placeholder of its own
const UPDATED_AT = expect.any(String)

// move rows of one owner's section, whose featured rows are the ids given in their order
async function sendMoves(
	section: FeaturedOrderBatch["section"],
	featuredIds: string[],
	moves: FeaturedOrderMove[],
): Promise<{ appliedMoveCount: number; sentQueries: SentQuery[] }> {
	const sentQueries = stubConnectionPool(({ text }) =>
		text.startsWith("select") ? featuredIds.map((id, index) => [id, index + 1]) : [],
	)
	const appliedMoveCount = await db.transaction((transaction) =>
		setProfileOrders({ section, ownerId: "owner-1", moves, transaction }),
	)
	expect(sentQueries[0]?.text).toContain("pg_advisory_xact_lock")
	return { appliedMoveCount, sentQueries: sentQueries.slice(1) }
}

// the ids of a full section
const FULL_SECTION_IDS = Array.from({ length: 12 }, (_, index) => `item-${index + 1}`)

describe("a moved order", () => {
	test("each move applies to the order the last one left, and a position past the end appends", () => {
		const moves = [
			{ id: "c", position: 1 },
			{ id: "a", position: 0 },
			{ id: "d", position: 2 },
			{ id: "e", position: 9 },
		]
		expect(toMovedOrder({ featuredIds: ["a", "b", "c"], moves, limit: 12 })).toEqual({
			orderedIds: ["c", "d", "b", "e"],
			appliedMoveCount: 4,
		})
	})

	test("a new featured item on a full order stops the moves, and a move or a clear before it still applies", () => {
		const moves = [
			{ id: "item-12", position: 1 },
			{ id: "new-1", position: 1 },
			{ id: "item-1", position: 0 },
		]
		const { orderedIds, appliedMoveCount } = toMovedOrder({ featuredIds: FULL_SECTION_IDS, moves, limit: 12 })
		expect([orderedIds[0], orderedIds.length, appliedMoveCount]).toEqual(["item-12", 12, 1])

		// a clear makes room for the next row
		const clearThenFeatureMoves = [
			{ id: "item-1", position: 0 },
			{ id: "new-1", position: 12 },
		]
		expect(
			toMovedOrder({ featuredIds: FULL_SECTION_IDS, moves: clearThenFeatureMoves, limit: 12 }).appliedMoveCount,
		).toBe(2)
	})
})

describe("a profile order", () => {
	test("a batch reads the owner's featured topics once and writes every changed row in one update", async () => {
		const { appliedMoveCount, sentQueries } = await sendMoves(
			"topics",
			["topic-1", "topic-2", "topic-3"],
			[
				{ id: "topic-9", position: 2 },
				{ id: "topic-3", position: 0 },
			],
		)
		expect(appliedMoveCount).toBe(2)

		// the first topic keeps its position, so the update leaves it out
		expect(sentQueries.map(({ text }) => text)).toEqual([
			'select "id", "profile_order" from "topics" where ("topics"."profile_order" is not null and "topics"."owner_id" in ($1)) order by "topics"."profile_order" asc, "topics"."id" asc limit $2 for no key update',
			'update "topics" set "profile_order" = moved.position, "updated_at" = $1 from (values ($2::text,$3::integer),($4::text,$5::integer),($6::text,$7::integer)) as moved(id,position) where "topics"."id" = moved.id',
		])
		expect(sentQueries[1]?.values).toEqual([UPDATED_AT, "topic-9", 2, "topic-2", 3, "topic-3", null])
	})

	test("an order that a batch leaves as it was writes nothing", async () => {
		const { appliedMoveCount, sentQueries } = await sendMoves("topics", ["topic-1"], [{ id: "topic-1", position: 1 }])
		expect(appliedMoveCount).toBe(1)
		expect(sentQueries).toHaveLength(1)
	})

	test("reject a thirteenth featured item in every section without a write", async () => {
		for (const section of ["topics", "films", "podcasts", "posts"] as const) {
			const { appliedMoveCount, sentQueries } = await sendMoves(section, FULL_SECTION_IDS, [
				{ id: "new-1", position: 1 },
			])
			expect(appliedMoveCount).toBe(0)
			expect(sentQueries).toHaveLength(1)
		}
	})

	test("a podcast episode's, a film's, and a Topic Post's featured items are its owner's alone", async () => {
		const scopeFilters = {
			podcasts: '"episodes"."topic_id" in (select "id" from "topics" where "topics"."owner_id" in ($1))',
			films:
				'"topic_videos"."episode_id" in (select "id" from "episodes" where "episodes"."topic_id" in (select "id" from "topics" where "topics"."owner_id" in ($1)))',
			posts: '"topic_posts"."author_user_id" in ($1)',
		}
		for (const section of ["podcasts", "films", "posts"] as const) {
			const { sentQueries } = await sendMoves(section, [], [{ id: "item-1", position: 1 }])
			expect(sentQueries[0]?.text).toContain(scopeFilters[section])
			expect(sentQueries[0]?.values).toEqual(["owner-1", 13])
		}
	})

	test("removed podcast episodes release their films' featured items among each owner's featured films", async () => {
		// two featured films of two owners, and a write returns no row
		const sentQueries = stubConnectionPool(({ text }) =>
			text.startsWith("select")
				? [
						["film-1", "owner-1"],
						["film-2", "owner-2"],
					]
				: [],
		)
		expect(await releaseTopicVideoProfileOrders(["episode-1", "episode-2"], db)).toEqual(["owner-1", "owner-2"])

		// the read takes the featured films of those podcast episodes alone
		expect(sentQueries[0]?.text).toContain('"topic_videos"."episode_id" in ($1, $2)')
		expect(sentQueries[0]?.text).toContain('"topic_videos"."profile_order" is not null')

		// one update clears both films, and one numbers the films left in each owner's order
		expect(sentQueries).toHaveLength(3)
		expect(sentQueries[1]?.values).toEqual([null, UPDATED_AT, "film-1", "film-2"])
		expect(sentQueries[2]?.text).toContain("row_number() over (partition by (select owner_topics.owner_id")
		expect(sentQueries[2]?.values).toEqual([UPDATED_AT, "owner-1", "owner-2"])
	})

	test("a podcast episode whose film is not featured releases nothing", async () => {
		const sentQueries = stubConnectionPool(() => [])
		expect(await releaseTopicVideoProfileOrders(["episode-1"], db)).toEqual([])
		expect(sentQueries.some(({ text }) => text.startsWith("update"))).toBe(false)
	})

	test("a deleted Topic Post releases its featured position among its author's featured items", async () => {
		// the post's author, then the post at position two, and a write returns no row
		const sentQueries = stubConnectionPool(({ text }) => {
			if (text.startsWith('select "author_user_id" from "topic_posts"')) {
				return [["author-1"]]
			}
			return text.startsWith("select") ? [[2]] : []
		})
		expect(await releaseTopicPostProfileOrder("post-1", db)).toBe("author-1")

		// the rows below it move up inside that author's featured items alone
		expect(sentQueries.at(-1)?.text).toContain("row_number() over (partition by ")
		expect(sentQueries.at(-1)?.text).toContain('"topic_posts"."author_user_id" in ($2)')
		expect(sentQueries.at(-1)?.values).toEqual([UPDATED_AT, "author-1"])
	})

	test("a topic leaving the public set releases its items' featured positions in the same statements for one post or fifty", async () => {
		// send the release of a topic with that many featured Topic Posts by two authors, one featured podcast episode, and
		// one featured film
		const releaseTopic = async (topicPostCount: number) => {
			const rowsByQueryText: [queryText: string, rows: unknown[][]][] = [
				['select "owner_id" from "topics"', [["owner-1"]]],
				[
					'with "cleared_posts" as (update "topic_posts"',
					Array.from({ length: Math.min(2, topicPostCount) }, (_, index) => [`author-${index}`]),
				],
				['select "id" from "episodes"', [["episode-1"]]],
				['from "topic_videos" inner join "episodes"', [["film-1", "owner-1"]]],
				// the topic holds position two, and a write returns no row
				["select", [[2]]],
			]
			const sentQueries = stubConnectionPool(
				({ text }) => rowsByQueryText.find(([queryText]) => text.includes(queryText))?.[1] ?? [],
			)
			return { releasedUserIds: await releaseTopicProfileOrders("topic-1", db), sentQueries }
		}

		// the owner's and each author's profiles changed
		const { releasedUserIds, sentQueries } = await releaseTopic(50)
		expect(releasedUserIds).toEqual(["owner-1", "author-0", "author-1"])
		expect(sentQueries).toHaveLength((await releaseTopic(1)).sentQueries.length)

		// each release clears its rows and closes the gaps they leave
		const clearedTables = sentQueries
			.filter(({ text }) => text.includes('"profile_order" = $1'))
			.map(({ text }) => text.match(/update "([^"]+)"/)?.[1])
		expect(clearedTables).toEqual(["topic_posts", "episodes", "topic_videos", "topics"])

		// Check that the clear binds the Topic once and returns only distinct authors.
		const clearedPosts = sentQueries.find(({ text }) => text.startsWith('with "cleared_posts"'))
		expect(clearedPosts?.text).toContain('select distinct "author_user_id"')
		expect(clearedPosts?.values).toEqual([null, UPDATED_AT, "topic-1"])

		// the film read takes the featured films of the topic's podcast episodes
		const filmRead = sentQueries.find(({ text }) => text.includes('from "topic_videos" inner join'))
		expect(filmRead?.text).toContain('"episodes"."topic_id" = $1')
		expect(filmRead?.values).toEqual(["topic-1"])
	})

	test("a topic whose only featured item is one of its films still names its owner", async () => {
		// the topic's owner, one featured film, and nothing else featured
		stubConnectionPool(({ text }) => {
			if (text.startsWith('select "owner_id" from "topics"')) {
				return [["owner-1"]]
			}
			// the film, and no other featured row
			if (text.includes('from "topic_videos" inner join "episodes"')) {
				return [["film-1", "owner-1"]]
			}
			return text.startsWith('select "profile_order"') ? [[null]] : []
		})

		// the owner's profile changed
		expect(await releaseTopicProfileOrders("topic-1", db)).toEqual(["owner-1"])
	})

	test("a topic with nothing featured releases nothing", async () => {
		// the topic's owner, no featured Topic Post, no featured podcast episode, no featured film, and no order on the topic
		stubConnectionPool(({ text }) => {
			if (text.startsWith('select "owner_id" from "topics"')) {
				return [["owner-1"]]
			}
			return text.startsWith('select "profile_order"') ? [[null]] : []
		})

		// nothing is released, so no profile changed
		expect(await releaseTopicProfileOrders("topic-1", db)).toEqual([])
	})
})
