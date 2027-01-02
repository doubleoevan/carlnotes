// team page tests: a member reads the cards, films, and Topic Posts of every topic of the team, a visitor and a pending
// invitee those of its public topics alone, a pending invitee's topic table keeps every topic, a team with no film
// lists none, and each list of topics and Topic Posts is one limited page with the count of the whole list. the members
// read returns only activated rows unless the reader is a leader
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { CARDS_PAGE_SIZE, TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import { restoreConnectionPool, type SentQuery, stubConnectionPool, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { topics } from "@carlnotes/db/schema/topics"
import * as teamPageAccess from "@carlnotes/db/teamPageAccess"
import * as mentions from "../chat/mentions"
import { toJsonCursor } from "../cursors"
import * as topicCards from "../home/topicCards"
import * as topicTableRows from "../topic/topicTableRows"
import * as topicPostCards from "../topicPost/topicPostCards"
import type { TopicPostRow } from "../topicPost/topicPosts"
import { loadTeamPage, readTeamMembers, type TeamPageResult } from "./teamPage"

// put the connection pool and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the ready films of published podcast episodes as the films read selects them: the podcast episode, its topic, the
// film's profile order, whether the topic is public, and its owner. the public topic's film is featured
const FILM_ROWS = [
	["episode-public", "topic-public", 1, true, "owner-1"],
	["episode-private", "topic-private", null, false, "owner-1"],
]

// a team topic named by its id, with its visibility
type TeamTopic = { id: string; visibility: "public" | "private" }

// a team's public topic and its private topic
const TEAM_TOPICS: TeamTopic[] = [
	{ id: "topic-public", visibility: "public" },
	{ id: "topic-private", visibility: "private" },
]

// whether a read keeps the team's public topics alone, by its filter and not its selected columns
function isPublicOnlyRead(queryText: string): boolean {
	return queryText.slice(queryText.indexOf(" where ")).includes('"topics"."visibility" = $')
}

// one page of the team's topics as the paged topic read returns it: the topics the read's filter keeps, after the
// read's offset and up to its limit, each with the count of every topic the filter keeps and no featured one
function toTopicPageRows({ text, values }: SentQuery, teamTopics: TeamTopic[]): unknown[][] {
	// the topics the read keeps, and the page's offset and limit from the read's last parameters
	const keptTopics = isPublicOnlyRead(text)
		? teamTopics.filter(({ visibility }) => visibility === "public")
		: teamTopics

	// the offset is left out of a read of the first page
	const hasOffset = / offset \$\d+$/.test(text)
	const topicPageLimit = Number(values.at(hasOffset ? -2 : -1))
	const topicPageOffset = hasOffset ? Number(values.at(-1)) : 0
	return keptTopics
		.slice(topicPageOffset, topicPageOffset + topicPageLimit)
		.map((teamTopic) => [...toTableRow(topics, teamTopic), keptTopics.length, 0])
}

// a public team that holds the given topics, read by a member or by anyone else. the films read returns the given films
// of the topics its filter keeps, and every query sent is returned
function stubTeamPage(
	role: "member" | null,
	{ filmRows = FILM_ROWS, isInvited = false, teamTopics = TEAM_TOPICS } = {},
): SentQuery[] {
	// the team opens for the reader, with no chat mention
	spyOn(teamPageAccess, "loadTeamPageAccess").mockResolvedValue({
		team: { id: "team-1", name: "Design Guild", description: null, isPublic: true, avatarKey: null } as never,
		role,
		hasRequestedToJoin: false,
		isInvited,
		canOpen: true,
	})
	spyOn(mentions, "loadTeamChatMentions").mockResolvedValue(new Map())

	// each topic's table row and card by its id, each podcast episode's card by its id, and each Topic Post's card by
	// its id, in place of the reactions read
	spyOn(topicTableRows, "toTopicTableRows").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(topicCards, "loadPodcastEpisodeCards").mockImplementation(async (podcastEpisodeIds) =>
		podcastEpisodeIds.map((podcastEpisodeId) => ({ podcastEpisode: { id: podcastEpisodeId } }) as never),
	)
	spyOn(topicPostCards, "toTopicPostCards").mockImplementation(async (topicPostRows) =>
		topicPostRows.map(({ topicPost }) => ({ id: topicPost.id }) as never),
	)

	return stubConnectionPool((sentQuery) => {
		// the films of the topics the read keeps
		if (sentQuery.text.includes('inner join "topic_videos"')) {
			return isPublicOnlyRead(sentQuery.text) ? filmRows.filter(([, , , isTopicPublic]) => isTopicPublic) : filmRows
		}

		// a page of the team's topics. every other read returns no row, so the team has no member and no Topic Post
		const isTopicPageRead = sentQuery.text.includes('from "topics"') && sentQuery.text.includes("count(*) over ()")
		return isTopicPageRead ? toTopicPageRows(sentQuery, teamTopics) : []
	})
}

// the page of a team that opened, or an error for a page that did not
async function loadVisibleTeamPage(userId: string | null): Promise<Extract<TeamPageResult, { status: "visible" }>> {
	const teamPageResult = await loadTeamPage(userId, "team-1")
	if (teamPageResult.status !== "visible") {
		throw new Error("the team page did not open")
	}
	return teamPageResult
}

// the page's film cards by their podcast episodes' ids
async function loadFilmPodcastEpisodeIds(userId: string | null): Promise<string[]> {
	const { team } = await loadVisibleTeamPage(userId)
	return (team.topicPodcastEpisodeVideoCards ?? []).map((filmCard) => filmCard.podcastEpisode.id)
}

// the Topic Posts read among the queries sent
function toTopicPostRead(sentQueries: SentQuery[]): SentQuery | undefined {
	return sentQueries.find(({ text }) => text.includes('from "topic_posts"'))
}

test("a member sees the films and reads the Topic Posts of every topic of the team, the featured film first", async () => {
	const sentQueries = stubTeamPage("member")
	expect(await loadFilmPodcastEpisodeIds("user-1")).toEqual(["episode-public", "episode-private"])
	expect(isPublicOnlyRead(toTopicPostRead(sentQueries)?.text ?? "")).toBe(false)
})

test("a visitor sees the films and reads the Topic Posts of the team's public topics alone", async () => {
	const sentQueries = stubTeamPage(null)
	expect(await loadFilmPodcastEpisodeIds(null)).toEqual(["episode-public"])
	expect(isPublicOnlyRead(toTopicPostRead(sentQueries)?.text ?? "")).toBe(true)
})

test("a pending invitee keeps every topic in the table and reads the cards of the public topics alone", async () => {
	const sentQueries = stubTeamPage(null, { isInvited: true })
	const { team } = await loadVisibleTeamPage("user-invited")
	expect(isPublicOnlyRead(toTopicPostRead(sentQueries)?.text ?? "")).toBe(true)

	// the topic cards, the films, and the podcast episodes take the public topic alone
	expect(team.topicCards.map(({ id }) => id)).toEqual(["topic-public"])
	expect(team.topicPodcastEpisodeVideoCards?.map(({ podcastEpisode }) => podcastEpisode.id)).toEqual(["episode-public"])
	const podcastEpisodeReads = sentQueries.filter(({ text }) => text.startsWith('select "episodes"."id"'))
	expect(podcastEpisodeReads.every(({ text }) => isPublicOnlyRead(text))).toBe(true)

	// the topic table still lists both topics
	expect(team.topics.map(({ id }) => id)).toEqual(["topic-public", "topic-private"])
	expect(team.topicsPage).toEqual({ page: 0, totalCount: 2 })
})

test("a team with no ready film lists no film", async () => {
	stubTeamPage("member", { filmRows: [] })
	expect(await loadFilmPodcastEpisodeIds("user-1")).toEqual([])
})

test("a team page with more topics than a page holds reads one page of each list, a non-member's public topics alone", async () => {
	// a team of nine public topics and sixty private ones, more than a page of cards and a page of the table hold
	const teamTopics: TeamTopic[] = [
		...Array.from({ length: 9 }, (_, i): TeamTopic => ({ id: `public-${i}`, visibility: "public" })),
		...Array.from({ length: 60 }, (_, i): TeamTopic => ({ id: `private-${i}`, visibility: "private" })),
	]

	// a visitor's page holds a full page of public cards and a full table page of public topics, with their counts
	const visitorQueries = stubTeamPage(null, { teamTopics })
	const visitorPage = await loadVisibleTeamPage(null)
	expect(visitorPage.team.topicCards.map(({ id }) => id)).toEqual(
		Array.from({ length: CARDS_PAGE_SIZE }, (_, i) => `public-${i}`),
	)
	expect(visitorPage.team.topicCardsPage).toEqual({ page: 0, totalCount: 9 })
	expect(visitorPage.team.topics.map(({ id }) => id)).toEqual(Array.from({ length: 9 }, (_, i) => `public-${i}`))
	expect(visitorPage.team.topicsPage).toEqual({ page: 0, totalCount: 9 })

	// every topic read keeps the public topics in its filter, before its limit
	const visitorTopicReads = visitorQueries.filter(({ text }) => text.includes("count(*) over ()"))
	expect(visitorTopicReads.length).toBeGreaterThanOrEqual(2)
	for (const { text } of visitorTopicReads) {
		expect(text).toMatch(/"topics"\."visibility" = \$\d+.* limit \$\d+/)
	}

	// a member's page holds one page of every topic's cards and one table page, own topics first, then oldest first
	restoreConnectionPool()
	mock.restore()
	const memberQueries = stubTeamPage("member", { teamTopics })
	const memberPage = await loadVisibleTeamPage("user-1")
	expect(memberPage.team.topicCards).toHaveLength(CARDS_PAGE_SIZE)
	expect(memberPage.team.topicCardsPage).toEqual({ page: 0, totalCount: 69 })
	expect(memberPage.team.topics).toHaveLength(TOPIC_TABLE_PAGE_SIZE)
	expect(memberPage.team.topicsPage).toEqual({ page: 0, totalCount: 69 })

	// the table lists the team's own topics first, then the oldest first
	const tableRead = memberQueries.find(({ text }) => text.includes('order by "topics"."team_id" is not distinct from'))
	expect(tableRead?.text).toContain('"topics"."created_at" asc, "topics"."id" asc limit')

	// the table, the cards, the podcast episodes, the films, and the Topic Posts each read the team's own and shared
	// topics as one list of ids, with no OR between two IN lists
	const teamTopicReads = memberQueries.filter(({ text }) => text.includes('"team_topics"'))
	expect(teamTopicReads).toHaveLength(5)
	for (const { text } of teamTopicReads) {
		expect(text).toContain('"topics"."id" in ((select "id" from "topics" where "topics"."team_id" in ($')
		expect(text).not.toMatch(/ or "topics"\."(id|team_id)" in \(/)
	}
})

test("a signed-in non-member's table holds a full page of public topics and counts every public one", async () => {
	// a team of seventy topics, every seventh one private, so private topics sit among the first fifty
	const teamTopics = Array.from(
		{ length: 70 },
		(_, topicIndex): TeamTopic => ({
			id: `topic-${topicIndex}`,
			visibility: topicIndex % 7 === 0 ? "private" : "public",
		}),
	)
	stubTeamPage(null, { teamTopics })

	// the table holds fifty public topics, no private one, and a count of the sixty public ones
	const { team } = await loadVisibleTeamPage("user-other")
	const publicTopicIds = teamTopics.filter(({ visibility }) => visibility === "public").map(({ id }) => id)
	expect(publicTopicIds).toHaveLength(60)
	expect(team.topics.map(({ id }) => id)).toEqual(publicTopicIds.slice(0, TOPIC_TABLE_PAGE_SIZE))
	expect(team.topicsPage).toEqual({ page: 0, totalCount: 60 })
})

test("the Topic Posts read takes one page of the topics' published posts, the featured ones first, then the newest", async () => {
	const sentQueries = stubTeamPage("member")
	await loadTeamPage("user-1", "team-1")

	// one read of the topic posts and one of their reactions, in the profile order
	const topicPostReads = sentQueries.filter(({ text }) => text.includes('from "topic_posts"'))
	expect(topicPostReads).toHaveLength(1)
	expect(topicPostCards.toTopicPostCards).toHaveBeenCalledTimes(1)
	expect(topicPostReads[0]?.text).toContain('"topic_posts"."published_at" is not null')
	expect(topicPostReads[0]?.text).toContain('"topics"."team_id" in ($')
	expect(topicPostReads[0]?.text).toContain(
		'order by "topic_posts"."profile_order" is null, "topic_posts"."profile_order" asc, "topic_posts"."published_at" desc',
	)
	expect(topicPostReads[0]?.text).toMatch(/ limit \$\d+$/)
	expect(topicPostReads[0]?.values.at(-1)).toBe(CARDS_PAGE_SIZE)
})

test("a team page lists the first six Topic Posts in profile order", async () => {
	// fourteen featured posts and six more on one topic, in the order the read returns them
	stubTeamPage("member")
	const topicPostRows = Array.from({ length: 20 }, (_, i) => ({
		topicPost: { id: `post-${i}`, topicId: "topic-public", profileOrder: i < 14 ? i + 1 : null },
	})) as TopicPostRow[]
	const loadRowsSpy = spyOn(topicPostCards, "loadProfileOrderTopicPostPage").mockResolvedValue({
		rows: topicPostRows.slice(0, 6),
		position: { page: 0, totalCount: 20 },
		featuredCount: 14,
	})

	// the page holds six in that order, from one read of the topic posts and one of their reactions
	const { team } = await loadVisibleTeamPage("user-1")
	expect(team.topicPostCards.map(({ id }) => id)).toEqual(
		topicPostRows.slice(0, 6).map(({ topicPost }) => topicPost.id),
	)
	expect(team.topicPostCardsPage).toEqual({ page: 0, totalCount: 20 })
	expect(loadRowsSpy).toHaveBeenCalledTimes(1)
	expect(topicPostCards.toTopicPostCards).toHaveBeenCalledTimes(1)
})

// the team's member rows in join order: a leader, a pending request, a hidden member, a hidden pending request, and a
// visible member. each row is its user id, whether it is active, whether it is visible, and its role
const MEMBER_ROWS: [string, boolean, boolean, string][] = [
	["user-leader", true, true, "leader"],
	["user-pending", false, true, "member"],
	["user-hidden", true, false, "member"],
	["user-pending-hidden", false, false, "member"],
	["user-visible", true, true, "member"],
]

// the member rows a members read keeps under the filters its sql names, each filter's value read from its parameter
function toFilteredMemberRows({ text, values }: SentQuery): typeof MEMBER_ROWS {
	// read the filter each column is compared against, or undefined for a column the read does not filter
	const toFilterValue = (columnName: string): unknown => {
		const filterMatch = text.match(new RegExp(`"team_members"\\."${columnName}" = \\$(\\d+)`))
		return filterMatch ? values[Number(filterMatch[1]) - 1] : undefined
	}
	const activeFilterValue = toFilterValue("is_active")
	const visibleFilterValue = toFilterValue("is_member_visible")

	// keep the rows that match every filter the read names
	return MEMBER_ROWS.filter(
		([, isActive, isMemberVisible]) =>
			(activeFilterValue === undefined || activeFilterValue === isActive) &&
			(visibleFilterValue === undefined || visibleFilterValue === isMemberVisible),
	)
}

// open the team page for a reader with the given role, the members read stubbed with the member rows. returns the
// shown member ids, the hidden member count, and how many member rows the read returned
async function loadTeamPageMembers(
	role: "leader" | "member" | null,
): Promise<{ memberIds: string[]; hiddenMemberCount: number; fetchedMemberRowCount: number }> {
	// the team opens for the reader, with no chat mention, no topic table row, and no card
	spyOn(teamPageAccess, "loadTeamPageAccess").mockResolvedValue({
		team: { id: "team-1", name: "Design Guild", description: null, isPublic: true, avatarKey: null } as never,
		role,
		hasRequestedToJoin: false,
		isInvited: false,
		canOpen: true,
	})
	spyOn(mentions, "loadTeamChatMentions").mockResolvedValue(new Map())
	spyOn(topicTableRows, "toTopicTableRows").mockResolvedValue([])
	spyOn(topicCards, "toTopicCards").mockResolvedValue([])
	spyOn(topicPostCards, "toTopicPostCards").mockResolvedValue([])

	// return the member rows for the member reads, and no row for every other read
	let fetchedMemberRowCount = 0
	stubConnectionPool((sentQuery) => {
		if (!sentQuery.text.includes('from "team_members"')) {
			return []
		}

		// the hidden members' count
		const memberRows = toFilteredMemberRows(sentQuery)
		if (sentQuery.text.startsWith("select count(*)")) {
			return [[memberRows.length, memberRows.length, 1, 2, role ? 0 : 1]]
		}

		// the members read returns the rows in its column order
		fetchedMemberRowCount += memberRows.length
		return memberRows.map(([userId, isActive, isMemberVisible, memberRole]) => [
			userId,
			"2026-08-07T09:15:00.000001Z",
			userId,
			null,
			null,
			memberRole,
			isMemberVisible,
			isActive,
		])
	})

	// read the members and the hidden count off the page
	const teamPageResult = await loadTeamPage(role ? "user-leader" : null, "team-1")
	if (teamPageResult.status !== "visible") {
		throw new Error("the team page did not open")
	}
	const memberIds = teamPageResult.team.members.map((teamMember) => teamMember.userId)
	return { memberIds, hiddenMemberCount: teamPageResult.team.hiddenMemberCount, fetchedMemberRowCount }
}

test("rejects mixed pagination and repeats the access check on a later member page", async () => {
	// Keep malformed boundaries out of Postgres.
	const cursor = toJsonCursor({ at: "2026-08-07T09:15:00.000001Z", id: "member1" })
	const page = { teamId: "team-1", userId: "user-1", cursor }
	expect(await readTeamMembers({ ...page, page: 2 })).toBe("invalidCursor")
	expect(await readTeamMembers({ ...page, cursor: "bad" })).toBe("invalidCursor")

	// Deny the next page after access is lost.
	const access = spyOn(teamPageAccess, "loadTeamPageAccess").mockResolvedValue(null)
	expect(await readTeamMembers(page)).toBeNull()
	expect(access).toHaveBeenCalledWith("user-1", "team-1")
})

test("a visitor sees the visible active members and a count of the hidden active ones, and reads no hidden row", async () => {
	const teamPageMembers = await loadTeamPageMembers(null)
	expect(teamPageMembers.memberIds).toEqual(["user-leader", "user-visible"])
	expect(teamPageMembers.hiddenMemberCount).toBe(1)
	expect(teamPageMembers.fetchedMemberRowCount).toBe(2)
})

test("a member sees every active member, hidden ones included, and no hidden count", async () => {
	const teamPageMembers = await loadTeamPageMembers("member")
	expect(teamPageMembers.memberIds).toEqual(["user-leader", "user-hidden", "user-visible"])
	expect(teamPageMembers.hiddenMemberCount).toBe(0)
	expect(teamPageMembers.fetchedMemberRowCount).toBe(3)
})

test("a leader sees every member and every request to join, and no hidden count", async () => {
	const teamPageMembers = await loadTeamPageMembers("leader")
	expect(teamPageMembers.memberIds).toEqual(MEMBER_ROWS.map(([userId]) => userId))
	expect(teamPageMembers.hiddenMemberCount).toBe(0)
	expect(teamPageMembers.fetchedMemberRowCount).toBe(5)
})
