// the podcast episode and Topic Video sections give each topic its first card before more cards fill a short section,
// and the Topic Video section reads the ready videos of the filter's published podcast episodes, featured ones first
import { afterEach, expect, mock, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import { eq } from "drizzle-orm"
import { loadProfileTopicVideoIds, toProfileSectionRowIds } from "./profilePodcastEpisodeSections"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("each topic gets its first card before the remaining cards fill the section in rank order", () => {
	// the second episode of the leading topic outranks the first episode of the other topic
	const profileSectionRowIds = toProfileSectionRowIds([
		{ id: "episode-a2", topicId: "topic-a", profileOrder: null },
		{ id: "episode-a1", topicId: "topic-a", profileOrder: null },
		{ id: "missing", topicId: null, profileOrder: null },
		{ id: "episode-b1", topicId: "topic-b", profileOrder: null },
		{ id: "episode-b2", topicId: "topic-b", profileOrder: null },
	])
	expect(profileSectionRowIds).toEqual({
		rowIds: ["episode-a2", "episode-b1", "episode-a1", "episode-b2"],
		featuredCount: 0,
	})
})

test("two featured cards from one topic lead, and its extra card fills a place without counting as featured", () => {
	// featured picks retain their positions above the unfeatured topics
	const profileSectionRowIds = toProfileSectionRowIds([
		{ id: "episode-a1", topicId: "topic-a", profileOrder: 1 },
		{ id: "episode-a2", topicId: "topic-a", profileOrder: 2 },
		{ id: "episode-a3", topicId: "topic-a", profileOrder: null },
		{ id: "episode-b1", topicId: "topic-b", profileOrder: null },
	])
	expect(profileSectionRowIds).toEqual({
		rowIds: ["episode-a1", "episode-a2", "episode-b1", "episode-a3"],
		featuredCount: 2,
	})
})

test("a single topic fills twelve places and a shorter catalog shows every card once", () => {
	// the same ranked list feeds either the Topic Video or the podcast section
	const profileSectionRows = Array.from({ length: 15 }, (_, index) => ({
		id: String(index),
		topicId: "topic",
		profileOrder: null,
	}))
	for (const episodeCount of [6, 12, 15]) {
		expect(toProfileSectionRowIds(profileSectionRows.slice(0, episodeCount)).rowIds).toEqual(
			profileSectionRows.slice(0, Math.min(12, episodeCount)).map(({ id }) => id),
		)
	}
})

test("more than twelve topics keep their leading cards and need no extra cards", () => {
	// the last topic still gets its first card even when the first topic has another high-ranking card
	const profileSectionRows = Array.from({ length: 13 }, (_, index) => ({
		id: String(index),
		topicId: String(index),
		profileOrder: null,
	}))
	const additionalEpisodeRow = { id: "extra", topicId: "0", profileOrder: null }
	expect(toProfileSectionRowIds(profileSectionRows.toSpliced(1, 0, additionalEpisodeRow)).rowIds).toEqual(
		profileSectionRows.map(({ id }) => id),
	)
})

test("the Topic Video section lists ready videos of the filter's published podcast episodes, featured videos first", async () => {
	// the read joins the ready Topic Videos of the published podcast episodes of the topics that match the filter
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicVideoIds(eq(topics.ownerId, "user-1"))
	const [topicVideoQuery] = sentQueries
	expect(topicVideoQuery?.text).toContain('inner join "topics" on "topics"."id" = "episodes"."topic_id"')
	expect(topicVideoQuery?.text).toContain(
		'inner join "topic_videos" on ("topic_videos"."episode_id" = "episodes"."id" and "topic_videos"."status" = $',
	)
	expect(topicVideoQuery?.text).toContain('"topics"."owner_id" = $')
	expect(topicVideoQuery?.values).toEqual(expect.arrayContaining(["ready", "user-1", "published"]))

	// every topic competes for a place before a prolific podcast can fill the candidate limit
	expect(topicVideoQuery?.text).toContain(
		'order by "topic_videos"."profile_order" is null, "topic_videos"."profile_order" asc, case when "topic_videos"."profile_order" is null then row_number() over (partition by "episodes"."topic_id"',
	)
	expect(topicVideoQuery?.text).toContain(
		'> 1 end, case when "topic_videos"."profile_order" is null then "episodes"."listener_count" end desc, "episodes"."published_at" desc',
	)
	expect(topicVideoQuery?.text).toMatch(/ limit \$\d+$/)
})
