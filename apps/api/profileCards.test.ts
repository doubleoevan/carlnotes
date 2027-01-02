// profile and team topic cards preserve visibility and featured order, and read one page of topics at a time with the
// counts of the whole list. the person's rank choices are read a page at a time too, and the podcast episode sections
// still read every topic
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { CARDS_PAGE_SIZE, TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import type { ProfileReadAccess } from "@carlnotes/db/profileReadAccess"
import { topics } from "@carlnotes/db/schema/topics"
import { eq, getTableColumns } from "drizzle-orm"
import * as topicCards from "./home/topicCards"
import {
	loadProfileCards,
	loadProfileRankChoicesPage,
	loadProfileTopicRows,
	loadProfileTopicTableRowPage,
	loadTeamTopicCardRowPage,
	toProfileCardTopicFilter,
	toProfileTableTopicFilter,
} from "./profileCards"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

test("a visitor's tiles take public topics of the person and of public teams that show the membership", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicRows({ profileUserId: "user-1", profileReadAccess: "public" })
	await loadProfileTopicRows({ profileUserId: "user-1", profileReadAccess: "person" })

	// both reads take the topics the person owns, and the ones that teams they lead own or have shared in, as one list
	for (const sentQuery of sentQueries) {
		expect(sentQuery.text).toContain('"topics"."owner_id" = $1')
		expect(sentQuery.text).toContain('"topics"."team_id" in (select "team_members"."team_id"')
		expect(sentQuery.text).toContain(') union all (select "topic_id" from "team_topics"')
		expect(sentQuery.text).toContain('"team_members"."role" =')
		expectOneTopicIdList(sentQuery.text)
	}

	// the visitor's read keeps shown public topics, and public teams that show the membership. an inspection Topic is
	// shown by a published podcast episode and any other by the Finding minimum
	expect(sentQueries[0]?.text).toContain('"teams"."is_public" =')
	expect(sentQueries[0]?.text).toContain('"team_members"."is_member_visible" =')
	expect(sentQueries[0]?.text).toContain('"topics"."visibility" =')
	expect(sentQueries[0]?.text).toMatch(/\(case when "topics"\."topic_kind" in \([$\d, ]+\) then/)
	expect(sentQueries[0]?.text).not.toContain('"topic_personal_source_contexts"')
	expect(sentQueries[1]?.text).not.toContain('"topics"."topic_kind"')

	// the person's read keeps every team, and leaves out another member's unconverted private topic
	expect(sentQueries[1]?.text).not.toContain('"teams"."is_public"')
	expect(sentQueries[1]?.text).not.toContain('"team_members"."is_member_visible"')
	expect(sentQueries[1]?.text).toContain('"topics"."visibility" <>')
	expect(sentQueries[1]?.text).toContain(
		'"topics"."id" not in (select "topic_id" from "topic_personal_source_contexts"',
	)
})

// a topic filter read as one list of topic ids, which an index reads, with no OR between two IN lists
function expectOneTopicIdList(queryText: string): void {
	expect(queryText).toContain('"topics"."id" in ((select "id" from "topics" where')
	expect(queryText).not.toMatch(/ or "topics"\."(id|team_id)" in \(/)
}

test("an admin's tiles take the person's own private topic only once its Personal sources text is converted", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicRows({ profileUserId: "user-1", profileReadAccess: "admin" })

	// the person's own topics, every one but an unconverted private one, and every team's as the person reads them
	expect(sentQueries[0]?.text).toContain(
		'("topics"."owner_id" = $1 and ("topics"."visibility" <> $2 or "topics"."id" not in',
	)
	expect(sentQueries[0]?.text).not.toContain('"teams"."is_public"')
})

test("an admin finds no inspection that isn't public on somebody else's profile, and the person finds them all", async () => {
	const INSPECTION_FILTER_PATTERN =
		/ and \("topics"\."topic_kind" in \([^)]*\) or "topics"\."visibility" = \$\d+\)\) order by /

	// read the profile as an admin, and then as the person
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicRows({ profileUserId: "user-1", profileReadAccess: "admin" })
	await loadProfileTopicRows({ profileUserId: "user-1", profileReadAccess: "person" })
	expect(sentQueries[0]?.text).toMatch(INSPECTION_FILTER_PATTERN)
	expect(sentQueries[1]?.text).not.toMatch(INSPECTION_FILTER_PATTERN)
})

test("the person's own table takes every topic of every team they are an active member of", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicTableRowPage(toProfileTableTopicFilter("user-1"), 0)

	// the owned topics and every team's as one list, leader or not, but another member's unconverted private topic
	expect(sentQueries[0]?.text).toContain(
		'where "topics"."id" in ((select "id" from "topics" where "topics"."owner_id" = $1) union all',
	)
	expectOneTopicIdList(sentQueries[0]?.text ?? "")
	expect(sentQueries[0]?.text).toContain('"team_members"."is_active" =')
	expect(sentQueries[0]?.text).not.toContain('"team_members"."role"')
	expect(sentQueries[0]?.text).toContain('"topics"."visibility" <>')
	expect(sentQueries[0]?.text).toContain('"topic_personal_source_contexts"')

	// one page of them, oldest first, with the count of every one
	expect(sentQueries[0]?.text).toContain("count(*) over ()")
	expect(sentQueries[0]?.text).toMatch(/order by "topics"\."created_at" asc, "topics"\."id" asc limit \$\d+$/)
	expect(sentQueries[0]?.values.at(-1)).toBe(TOPIC_TABLE_PAGE_SIZE)
})

test("topics read the person's own featured items first in their order, then most viewed, most followed, and newest", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadProfileTopicRows({ profileUserId: "user-1", profileReadAccess: "public" })

	// a featured position counts only on a topic the person owns, so a team topic its owner features does not lead
	const ownFeaturePosition = 'case when "topics"."owner_id" = $18 then "topics"."profile_order" end'
	expect(sentQueries[0]?.text).toContain(`order by ${ownFeaturePosition} is null`)
	expect(sentQueries[0]?.values.slice(17, 21)).toEqual(["user-1", "user-1", "user-1", "user-1"])
})

// a topic row in the table's column order, with its id and its visibility, and the whole list's counts after it. every
// other column is null
function toTopicPageRowValues(
	id: string,
	visibility: "public" | "private",
	{ totalCount = 1, featuredCount = 0 }: { totalCount?: number; featuredCount?: number } = {},
): unknown[] {
	return [...toTopicRowValues(id, visibility), totalCount, featuredCount]
}

test("a profile's topic cards are one page in the profile's order, with the featured count of every topic", async () => {
	// nine public topics, two of them featured, of which the read returns the page it names
	const sentQueries = stubConnectionPool(({ text, values }) => {
		if (!text.includes('from "topics"')) {
			return []
		}
		const topicPageOffset = / offset \$\d+$/.test(text) ? Number(values.at(-1)) : 0
		return Array.from({ length: Math.min(CARDS_PAGE_SIZE, 9 - topicPageOffset) }, (_, i) =>
			toTopicPageRowValues(`topic-${topicPageOffset + i}`, "public", { totalCount: 9, featuredCount: 2 }),
		)
	})
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(topicCards, "loadPodcastEpisodeCards").mockResolvedValue([])

	// the first and second pages of a visitor's cards
	const topicFilter = toProfileCardTopicFilter({ profileUserId: "user-1", profileReadAccess: "public" })
	const toProfileCards = (topicCardsPage: number): ReturnType<typeof loadProfileCards> =>
		loadProfileCards({ topicFilter, profileUserId: "user-1", userId: null, topicCardsPage })
	const firstPage = await toProfileCards(0)
	const secondPage = await toProfileCards(1)

	// each page holds six cards at most, the second continues where the first ended, and the counts cover all nine
	expect(firstPage.profileTopics.map(({ id }) => id)).toEqual(Array.from({ length: 6 }, (_, i) => `topic-${i}`))
	expect(secondPage.profileTopics.map(({ id }) => id)).toEqual(["topic-6", "topic-7", "topic-8"])
	expect(firstPage.profileTopicsPage).toEqual({ page: 0, totalCount: 9 })
	expect(secondPage.profileTopicsPage).toEqual({ page: 1, totalCount: 9 })
	expect(firstPage.pinnedTopicCount).toBe(2)
	expect(secondPage.pinnedTopicCount).toBe(2)

	// the reads are limited, put the person's own featured topics first, and break ties by id so no card repeats
	const topicReads = sentQueries.filter(({ text }) => text.includes('from "topics"') && text.includes("over ()"))
	expect(topicReads).toHaveLength(2)
	for (const { text } of topicReads) {
		expect(text).toContain('order by case when "topics"."owner_id" = $')
		expect(text).toContain('"topics"."created_at" desc, "topics"."id" asc limit')
		expect(text).toContain('count(case when "topics"."owner_id" = $')
	}

	// the second page's read starts right after the first page
	expect(topicReads[1]?.values.slice(-2)).toEqual([CARDS_PAGE_SIZE, CARDS_PAGE_SIZE])
})

test("a team's topic cards are one page, featured by position and newest, then views, followers, newest", async () => {
	const sentQueries = stubConnectionPool(() => [])
	await loadTeamTopicCardRowPage(eq(topics.teamId, "team-1"), 2)

	// one limited read in the profile order of every owner's featured positions, with the id breaking ties
	expect(sentQueries[0]?.text).toContain(
		'order by "topics"."profile_order" is null, "topics"."profile_order" asc, case when "topics"."profile_order" is null then "topics"."viewer_count" end desc, case when "topics"."profile_order" is null then "topics"."subscriber_count" end desc, "topics"."created_at" desc, "topics"."id" asc limit',
	)
	expect(sentQueries[0]?.values.slice(-2)).toEqual([CARDS_PAGE_SIZE, 2 * CARDS_PAGE_SIZE])
})

// a topic row in the table's column order, with its id and its visibility. every other column is null
function toTopicRowValues(id: string, visibility: "public" | "private"): unknown[] {
	const topicValues: Record<string, unknown> = { id, visibility }
	return Object.keys(getTableColumns(topics)).map((columnKey) => topicValues[columnKey] ?? null)
}

// a person with a featured Topic Video on a public topic and a Topic Video on a private topic. a visitor's read gets the
// public topic and its Topic Video alone
function stubProfileTopicVideos(): void {
	stubConnectionPool(({ text }) => {
		// the page of the person's topics. only a visitor's read keeps public teams alone
		const isPublicRead = text.includes('"teams"."is_public" =')
		if (text.includes("over ()")) {
			return [
				toTopicPageRowValues("topic-public", "public", { totalCount: isPublicRead ? 1 : 2 }),
				...(isPublicRead ? [] : [toTopicPageRowValues("topic-private", "private", { totalCount: 2 })]),
			]
		}

		// the Topic Videos of the topics the filter keeps, each with its topic's visibility and owner, and no podcast
		// episode beside them
		if (!text.includes('inner join "topic_videos"')) {
			return []
		}
		const topicVideoRows = [
			["episode-public", "topic-public", 1, true, "user-1"],
			["episode-private", "topic-private", null, false, "user-1"],
		]
		return isPublicRead ? topicVideoRows.slice(0, 1) : topicVideoRows
	})

	// each topic's card by its id, and each podcast episode's card by its id and its topic's
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(topicCards, "loadPodcastEpisodeCards").mockImplementation(async (podcastEpisodeIds) =>
		podcastEpisodeIds.map(
			(podcastEpisodeId) =>
				({
					podcastEpisode: { id: podcastEpisodeId },
					topic: { id: podcastEpisodeId.replace("episode", "topic") },
				}) as never,
		),
	)
}

// the first page of a profile's cards for a reader, with no featured list
function loadFirstProfileCards(
	profileReadAccess: ProfileReadAccess,
	userId: string | null,
): ReturnType<typeof loadProfileCards> {
	return loadProfileCards({
		topicFilter: toProfileCardTopicFilter({ profileUserId: "user-1", profileReadAccess }),
		profileUserId: "user-1",
		userId,
		topicCardsPage: 0,
	})
}

test("a visitor sees a person's Topic Videos on public topics alone, and the person sees every Topic Video", async () => {
	stubProfileTopicVideos()
	const visitorCards = await loadFirstProfileCards("public", null)
	const ownCards = await loadFirstProfileCards("person", "user-1")

	// the visitor's section holds the public topic's Topic Video alone
	expect(
		visitorCards.profileTopicPodcastEpisodeVideos.map((topicVideoCard) => topicVideoCard.podcastEpisode.id),
	).toEqual(["episode-public"])
	expect(visitorCards.pinnedTopicPodcastEpisodeVideoCount).toBe(1)

	// the person's holds both, the featured Topic Video first, each with whether its topic is public and owned
	expect(
		ownCards.profileTopicPodcastEpisodeVideos.map((topicVideoCard) => [
			topicVideoCard.podcastEpisode.id,
			topicVideoCard.isTopicPublic,
			topicVideoCard.isTopicOwned,
		]),
	).toEqual([
		["episode-public", true, true],
		["episode-private", false, true],
	])
	expect(ownCards.pinnedTopicPodcastEpisodeVideoCount).toBe(1)

	// the person's topic cards say whether each topic is public and owned
	expect(ownCards.profileTopics.map(({ id, isPublic, isOwned }) => [id, isPublic, isOwned])).toEqual([
		["topic-public", true, false],
		["topic-private", false, false],
	])
})

test("a podcast episode in both sections is read once, and each section keeps its own order", async () => {
	// the Topic Video read returns a featured Topic Video and another topic's, and the podcast episode read the same two
	// the other way
	stubProfileTopicVideos()
	restoreConnectionPool()
	stubConnectionPool(({ text }) => {
		const isTopicVideoSection = text.includes('inner join "topic_videos"')
		const topicVideoRows = [
			["episode-public", "topic-public", 1, true, "user-1"],
			["episode-private", "topic-private", null, false, "user-1"],
		]
		const isPodcastEpisodeRead = text.startsWith('select "episodes"."id"')
		return isPodcastEpisodeRead ? (isTopicVideoSection ? topicVideoRows : topicVideoRows.toReversed()) : []
	})
	const profileCards = await loadFirstProfileCards("public", null)

	// one read of the cards, each podcast episode once
	expect(topicCards.loadPodcastEpisodeCards).toHaveBeenCalledTimes(1)
	expect(topicCards.loadPodcastEpisodeCards).toHaveBeenCalledWith(["episode-public", "episode-private"])

	// the Topic Videos in the Topic Video read's order, and the podcast episodes in theirs
	const toPodcastEpisodeIds = (podcastEpisodeCards: { podcastEpisode: { id: string } }[]): string[] =>
		podcastEpisodeCards.map(({ podcastEpisode }) => podcastEpisode.id)
	expect(toPodcastEpisodeIds(profileCards.profileTopicPodcastEpisodeVideos)).toEqual([
		"episode-public",
		"episode-private",
	])
	expect(toPodcastEpisodeIds(profileCards.profilePodcastEpisodes)).toEqual(["episode-private", "episode-public"])
})

// the first page of cards of a person's twenty public topics, each card by its topic's id
function toFirstOfTwentyTopicPageRows(): unknown[] {
	return Array.from({ length: CARDS_PAGE_SIZE }, (_, i) =>
		toTopicPageRowValues(`topic-${i}`, "public", { totalCount: 20 }),
	)
}

test("signature podcasts show a podcast episode of the twentieth topic, past the first page of cards", async () => {
	// the first page of six of twenty topics, and one published podcast episode on the twentieth topic. a podcast read of
	// the page's topics alone would name topic-0 and find nothing
	stubConnectionPool(({ text, values }) => {
		if (text.includes("over ()")) {
			return toFirstOfTwentyTopicPageRows()
		}
		const isPodcastSectionRead = text.startsWith('select "episodes"."id"') && !text.includes('"topic_videos"')
		return isPodcastSectionRead && !values.includes("topic-0") ? [["episode-19", "topic-19", null, true, "user-1"]] : []
	})

	// each topic's card and each podcast episode's card by its id
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(topicCards, "loadPodcastEpisodeCards").mockImplementation(async (podcastEpisodeIds) =>
		podcastEpisodeIds.map(
			(podcastEpisodeId) => ({ podcastEpisode: { id: podcastEpisodeId }, topic: { id: "topic-19" } }) as never,
		),
	)

	// a visitor's first page leaves out the twentieth topic, and its podcast episode still shows
	const visitorCards = await loadFirstProfileCards("public", null)
	expect(visitorCards.profileTopics.map(({ id }) => id)).not.toContain("topic-19")
	expect(visitorCards.profilePodcastEpisodes.map(({ podcastEpisode }) => podcastEpisode.id)).toEqual(["episode-19"])
})

test("the person's own cards read no topic past the page, and the featured list reads its choices by the page", async () => {
	// the first page of six of twenty topics, and one choice more than a page holds
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes("over ()")) {
			return toFirstOfTwentyTopicPageRows()
		}
		// the choices
		return text.includes("limit $")
			? Array.from({ length: 51 }, (_, i) => [`topic-${i}`, `Topic ${i}`, null, i < 2])
			: []
	})
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(topicCards, "loadPodcastEpisodeCards").mockResolvedValue([])

	// the person's read sends the same queries as a visitor's
	await loadFirstProfileCards("public", null)
	const visitorQueryCount = sentQueries.length
	sentQueries.length = 0
	const ownCards = await loadProfileCards({
		topicFilter: toProfileCardTopicFilter({ profileUserId: "user-1", profileReadAccess: "person" }),
		profileUserId: "user-1",
		userId: "user-1",
		topicCardsPage: 0,
	})
	expect(ownCards.profileTopics).toHaveLength(CARDS_PAGE_SIZE)
	expect(sentQueries).toHaveLength(visitorQueryCount)

	// a page of choices holds fifty in one read, and names the page after it
	for (const section of ["topics", "posts"] as const) {
		sentQueries.length = 0
		const rankChoicesPage = await loadProfileRankChoicesPage("user-1", { section, page: 2 })
		expect(rankChoicesPage.rankChoices).toHaveLength(50)
		expect(rankChoicesPage.rankChoices[1]).toEqual({
			id: "topic-1",
			name: "Topic 1",
			topicName: null,
			isFeatured: true,
		})
		expect(rankChoicesPage.nextPage).toBe(3)
		expect(sentQueries).toHaveLength(1)
		expect(sentQueries[0]?.values.slice(-2)).toEqual([51, 100])
	}
})
