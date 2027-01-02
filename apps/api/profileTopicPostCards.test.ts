// a profile's Topic Posts: who reads which ones, one page in the profile's order, and the counts of the whole list
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { CARDS_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { loadProfileTopicPostCards } from "./profileCards"
import * as topicPostCards from "./topicPost/topicPostCards"
import type { TopicPostRow } from "./topicPost/topicPosts"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the profile order of Topic Posts: the featured ones by their position, then the newest first
const TOPIC_POST_ORDER_SQL =
	'order by "topic_posts"."profile_order" is null, "topic_posts"."profile_order" asc, "topic_posts"."published_at" desc'

test("a visitor reads Topic Posts of public topics, and the author all but those of an inspection they can't open", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicPostCards("user-1", false)
	await loadProfileTopicPostCards("user-1", true)

	// both reads take the person's published posts in the profile order, and the first filters on visibility
	expect(sentQueries[0]?.text).toContain('"topic_posts"."published_at" is not null')
	expect(sentQueries[0]?.text).toContain('"topic_posts"."author_user_id" = $1')
	expect(sentQueries[0]?.text).toContain('"topics"."visibility" = $2')
	expect(sentQueries[0]?.text).toContain(TOPIC_POST_ORDER_SQL)

	// the person reads every post on a topic that runs Scans, and a post on an inspection only if they can open it
	expect(sentQueries[1]?.text).toMatch(/"topic_posts"\."author_user_id" = \$1 and \("topics"\."topic_kind" in \(/)
	expect(sentQueries[1]?.text).toContain('"github_repository_grants"')

	// a read that names no page reads the first page of six, with the count of every post and of the featured ones
	for (const sentQuery of sentQueries) {
		expect(sentQuery.text).toContain("count(*) over ()")
		expect(sentQuery.text).toContain('count("topic_posts"."profile_order") over ()')
		expect(sentQuery.text).toMatch(/ limit \$\d+$/)
		expect(sentQuery.values.at(-1)).toBe(CARDS_PAGE_SIZE)
	}
})

test("a profile's Topic Posts are one page: the featured ones, then the rest newest first", async () => {
	// a row with its topic, its visibility, its profile order, and the day of November it was published. the test reads
	// only the fields below
	const toTopicPostRow = (id: string, topicId: string, profileOrder: number | null, day: number): TopicPostRow =>
		({
			topicPost: { id, topicId, profileOrder, publishedAt: new Date(Date.UTC(2026, 10, day)) },
			topic: { id: topicId, visibility: topicId === "topic-a" ? "public" : "private" },
		}) as TopicPostRow

	// the rows in the profile order: the featured post, then the rest newest first
	spyOn(topicPostCards, "loadProfileOrderTopicPostPage").mockResolvedValue({
		position: { page: 0, totalCount: 4 },
		featuredCount: 1,
		rows: [
			toTopicPostRow("post-a-featured", "topic-a", 1, 1),
			toTopicPostRow("post-a-new", "topic-a", null, 9),
			toTopicPostRow("post-b-new", "topic-b", null, 8),
			toTopicPostRow("post-b-old", "topic-b", null, 2),
		],
	})
	spyOn(topicPostCards, "toTopicPostCards").mockImplementation(async (topicPostRows) =>
		topicPostRows.map(
			({ topicPost }) => ({ id: topicPost.id, publishedAt: topicPost.publishedAt?.toISOString() ?? null }) as never,
		),
	)
	const profileTopicPostCards = await loadProfileTopicPostCards("user-1", true)

	// every post of the page in the order read, each with whether its topic is public, and the featured one counted
	expect(
		profileTopicPostCards.profileTopicPosts.map((topicPostCard) => [topicPostCard.id, topicPostCard.isTopicPublic]),
	).toEqual([
		["post-a-featured", true],
		["post-a-new", true],
		["post-b-new", false],
		["post-b-old", false],
	])
	expect(profileTopicPostCards.pinnedTopicPostCount).toBe(1)
})

test("a profile counts featured Topic Posts beyond its first page", async () => {
	// fourteen featured posts and six more, all on one topic
	const topicPostRows = Array.from({ length: 20 }, (_, i) => ({
		topicPost: { id: `post-${i}`, topicId: "topic-a", profileOrder: i < 14 ? i + 1 : null, publishedAt: new Date() },
		topic: { id: "topic-a", visibility: "public" },
	})) as TopicPostRow[]
	const loadRowsSpy = spyOn(topicPostCards, "loadProfileOrderTopicPostPage").mockResolvedValue({
		rows: topicPostRows.slice(0, 6),
		position: { page: 0, totalCount: 20 },
		featuredCount: 14,
	})
	spyOn(topicPostCards, "toTopicPostCards").mockImplementation(async (rows) =>
		rows.map(({ topicPost }) => ({ id: topicPost.id }) as never),
	)

	// a visitor sees six cards and the full counts
	const profileTopicPostCards = await loadProfileTopicPostCards("user-1", false, 0)
	expect(profileTopicPostCards.profileTopicPosts).toHaveLength(6)
	expect(profileTopicPostCards.profileTopicPostsPage?.totalCount).toBe(20)
	expect(profileTopicPostCards.pinnedTopicPostCount).toBe(14)
	expect(loadRowsSpy).toHaveBeenCalledTimes(1)
})
