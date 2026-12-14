// a team's Topic Post cards are one page of the published posts of its topics in the profile order, from one read of
// the posts and one call for their cards
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import * as topicPostCards from "../topicPost/topicPostCards"
import type { TopicPostRow } from "../topicPost/topicPosts"
import { loadTeamCards } from "./teamCards"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the topics of one team
const TEAM_TOPIC_FILTER = eq(topics.teamId, "team-1")

// the profile order of Topic Posts: the featured ones by their position, then the newest first
const TOPIC_POST_ORDER_SQL =
	'order by "topic_posts"."profile_order" is null, "topic_posts"."profile_order" asc, "topic_posts"."published_at" desc'

test("a team's Topic Post cards read the published posts of its topics once, in the profile order, one page at a time", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadTeamCards({ topicFilter: TEAM_TOPIC_FILTER, userId: "user-1", topicCardsPage: 0, topicPostsPage: 0 })

	// one read of the posts among the queries sent
	const topicPostReads = sentQueries.filter(({ text }) => text.includes('from "topic_posts"'))
	expect(topicPostReads).toHaveLength(1)
	expect(topicPostReads[0]?.text).toContain('"topics"."team_id" = $1')
	expect(topicPostReads[0]?.text).toContain('"topic_posts"."published_at" is not null')
	expect(topicPostReads[0]?.text).toContain(TOPIC_POST_ORDER_SQL)
	expect(topicPostReads[0]?.text).toContain("limit")
	expect(topicPostReads[0]?.values.at(-1)).toBe(6)
})

test("a team's Topic Post cards are the page's posts, in the order read, from one read of the posts and their reactions", async () => {
	// a featured post and a newer one on topic a, and two on topic b. the test reads only the fields below
	const toTopicPostRow = (id: string, topicId: string, profileOrder: number | null): TopicPostRow =>
		({ topicPost: { id, topicId, profileOrder, publishedAt: new Date() }, topic: { id: topicId } }) as TopicPostRow
	stubConnectionPool(() => [])
	const loadRowsSpy = spyOn(topicPostCards, "loadProfileOrderTopicPostPage").mockResolvedValue({
		position: { page: 0, totalCount: 4 },
		featuredCount: 1,
		rows: [
			toTopicPostRow("post-a-featured", "topic-a", 1),
			toTopicPostRow("post-a-new", "topic-a", null),
			toTopicPostRow("post-b-new", "topic-b", null),
			toTopicPostRow("post-b-old", "topic-b", null),
		],
	})
	const toCardsSpy = spyOn(topicPostCards, "toTopicPostCards").mockImplementation(async (topicPostRows) =>
		topicPostRows.map(({ topicPost }) => ({ id: topicPost.id }) as never),
	)

	// all four posts in the order read
	const teamCards = await loadTeamCards({
		topicFilter: TEAM_TOPIC_FILTER,
		userId: "user-1",
		topicCardsPage: 0,
		topicPostsPage: 0,
	})
	expect(teamCards.topicPostCards.map((topicPostCard) => topicPostCard.id)).toEqual([
		"post-a-featured",
		"post-a-new",
		"post-b-new",
		"post-b-old",
	])

	// one read of the rows, and one call for their cards, which reads their reactions once
	expect(loadRowsSpy).toHaveBeenCalledTimes(1)
	expect(toCardsSpy).toHaveBeenCalledTimes(1)
})
