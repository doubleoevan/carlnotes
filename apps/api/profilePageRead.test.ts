// profile page read tests: a failed news read still returns the profile and is never stored, a visitor's read fills
// the copy, the person's read and an admin's visitor audience are built for the reader and fill nothing, anyone else
// shares the copy with their own news and part, and every read holds one page of each paged list
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { TOPIC_TABLE_PAGE_SIZE } from "@carlnotes/contracts/cardPages"
import type { ProfileResponse } from "@carlnotes/contracts/profilePage"
import type { TopicUpdatesResponse } from "@carlnotes/contracts/topicUpdates"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as profileReadAccess from "@carlnotes/db/profileReadAccess"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import { toVisitorProfilePageKey } from "@carlnotes/db/visitorPageCaches"
import * as monitoring from "@carlnotes/server/monitoring"
import { getTableColumns } from "drizzle-orm"
import * as activityTopics from "./activityTopics"
import * as avatars from "./avatars"
import * as topicCards from "./home/topicCards"
import * as topicUpdatesCaches from "./news/topicUpdatesCaches"
import { toTestPageHead } from "./pageReadTestFixtures"
import * as profileCards from "./profileCards"
import { profilePageReadRoute, readProfilePageRead } from "./profilePageRead"
import * as profiles from "./profiles"
import * as pageHead from "./share/pageHead"
import { toSignedInApp } from "./testSession"
import * as topicsUserStates from "./topic/topicsUserState"
import * as topicTableRows from "./topic/topicTableRows"
import * as userBlocks from "./userBlocks"

// the profile the loader returns, and an empty first news page
const PROFILE = { userId: "person-1", username: "carl" } as ProfileResponse
const NEWS = { newsEvents: [], hasMore: false } as unknown as TopicUpdatesResponse

// the fake Redis map each test starts with, and the profile loader's spy
let storedValueByKey: Map<string, string>
let loadProfileSpy: ReturnType<typeof spyOn>

// a fresh Redis and the head and profile loaders stubbed before each test, and everything back after
beforeEach(() => {
	storedValueByKey = stubRedisClient()
	spyOn(pageHead, "loadProfilePageHeadFromProfile").mockResolvedValue(toTestPageHead("carl"))
	loadProfileSpy = spyOn(profiles, "loadProfile").mockResolvedValue(PROFILE)
	spyOn(console, "error").mockImplementation(() => {})
})

// the connection pool, the Redis client, and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

test("a failed news read still returns the profile, with no news, and leaves no copy", async () => {
	// the news read fails, and its failure is reported
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockRejectedValue(new Error("news is down"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})

	// the profile and its head return without news, and nothing is stored
	const profilePageRead = await readProfilePageRead({
		profileUserId: "person-1",
		sessionUserId: null,
		audienceUserId: null,
	})
	expect(profilePageRead).toEqual({
		head: toTestPageHead("carl"),
		profile: PROFILE,
		news: null,
		profileTopicUpdates: null,
		userState: null,
	})
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(storedValueByKey.has(toVisitorProfilePageKey("person-1"))).toBe(false)
})

test("a visitor's read fills the copy, and the next visitor's read loads nothing", async () => {
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	const visitorOptions = { profileUserId: "person-1", sessionUserId: null, audienceUserId: null }
	expect((await readProfilePageRead(visitorOptions))?.news).toEqual(NEWS)
	expect(storedValueByKey.has(toVisitorProfilePageKey("person-1"))).toBe(true)
	await readProfilePageRead(visitorOptions)
	expect(loadProfileSpy).toHaveBeenCalledTimes(1)
})

test("an admin reading as the visitor audience is built for that audience and fills no copy", async () => {
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	await readProfilePageRead({ profileUserId: "person-1", sessionUserId: "admin-1", audienceUserId: null })
	expect(loadProfileSpy.mock.calls[0]?.[1]).toBeNull()
	expect(storedValueByKey.has(toVisitorProfilePageKey("person-1"))).toBe(false)
})

test("the person's own read is built as them and fills no copy", async () => {
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	spyOn(profileReadAccess, "loadProfileReadAccess").mockResolvedValue("person")
	const profilePageRead = await readProfilePageRead({
		profileUserId: "person-1",
		sessionUserId: "person-1",
		audienceUserId: "person-1",
	})
	expect(loadProfileSpy.mock.calls[0]?.[1]).toBe("person-1")
	expect(profilePageRead?.userState).toBeNull()
	expect(storedValueByKey.has(toVisitorProfilePageKey("person-1"))).toBe(false)
})

test("a signed-in reader of someone else's profile shares the copy with their own news and part", async () => {
	// the reader reads as a visitor would, blocked the person, and follows one topic
	const readCachedTopicUpdatesSpy = spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	spyOn(profileReadAccess, "loadProfileReadAccess").mockResolvedValue("public")
	spyOn(userBlocks, "loadUserBlocksBetween").mockResolvedValue({
		blockedUserIds: new Set(["person-1"]),
		userBlockUserIds: new Set(["person-1"]),
	})
	const topicsUserState = {
		teamByTopicId: {},
		isEmailEnabledByTopicId: { "topic-1": true },
		reactionCountByTopicId: {},
	}
	const loadTopicsUserStateSpy = spyOn(topicsUserStates, "loadTopicsUserState").mockResolvedValue(topicsUserState)
	const readerOptions = { profileUserId: "person-1", sessionUserId: "reader-1", audienceUserId: "reader-1" }

	// the read fills the visitors' copy, built for no one, and lays the reader's part beside it
	const profilePageRead = await readProfilePageRead(readerOptions)
	expect(loadProfileSpy.mock.calls[0]?.[1]).toBeNull()
	expect(storedValueByKey.has(toVisitorProfilePageKey("person-1"))).toBe(true)
	expect(profilePageRead?.userState).toEqual({ ...topicsUserState, isBlocked: true })
	expect(loadTopicsUserStateSpy.mock.calls[0]?.[0]).toMatchObject({ userId: "reader-1", isInUserBlock: true })

	// the next reader's read loads the profile no more, and the news is each reader's own
	await readProfilePageRead(readerOptions)
	expect(loadProfileSpy).toHaveBeenCalledTimes(1)
	expect(readCachedTopicUpdatesSpy.mock.calls.map(([topicUpdatesRead]) => topicUpdatesRead.userId)).toEqual([
		null,
		"reader-1",
		"reader-1",
	])
})

// a profile with eight Topic Posts, whose read holds the first page of six and where it sits
const PROFILE_TOPIC_POST_IDS = ["post-1", "post-2", "post-3", "post-4", "post-5", "post-6", "post-7", "post-8"]
const PROFILE_WITH_TOPIC_POSTS = {
	...PROFILE,
	profileTopicPosts: PROFILE_TOPIC_POST_IDS.slice(0, 6).map((topicPostId) => ({ id: topicPostId })),
	profileTopicPostsPage: { page: 0, totalCount: 8 },
} as ProfileResponse

// the second page of the profile's Topic Posts, as a read of that page alone returns it
const SECOND_TOPIC_POSTS_PAGE = {
	profileTopicPosts: [{ id: "post-7" }, { id: "post-8" }],
	pinnedTopicPostCount: 0,
	profileTopicPostsPage: { page: 1, totalCount: 8 },
} as Awaited<ReturnType<typeof profileCards.loadProfileTopicPostCards>>

// the profile a route read returns, with the ids of its Topic Posts
async function readProfileRoute(path: string, userId?: string): Promise<ProfileResponse> {
	const app = userId ? toSignedInApp(profilePageReadRoute, userId) : profilePageReadRoute
	const response = await app.request(path)
	expect(response.status).toBe(200)
	const payload = (await response.json()) as { profile?: ProfileResponse } & ProfileResponse
	return payload.profile ?? payload
}

test("every profile read holds one page of Topic Posts, the first unless it names another", async () => {
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	loadProfileSpy.mockResolvedValue(PROFILE_WITH_TOPIC_POSTS)
	const loadTopicPostCardsSpy = spyOn(profileCards, "loadProfileTopicPostCards").mockResolvedValue(
		SECOND_TOPIC_POSTS_PAGE,
	)

	// a read that names no page, as a released app reads it, holds the first page and where it sits
	const firstPageProfile = await readProfileRoute("/profiles/person-1/page")
	expect(firstPageProfile.profileTopicPosts.map(({ id }) => id)).toEqual(PROFILE_TOPIC_POST_IDS.slice(0, 6))
	expect(firstPageProfile.profileTopicPostsPage).toEqual({ page: 0, totalCount: 8 })
	expect(loadProfileSpy.mock.calls[0]?.[2]).toMatchObject({ topicPostsPage: 0 })

	// the second page reads its own Topic Posts beside the copy the first read filled
	const secondPageProfile = await readProfileRoute("/profiles/person-1/page?paged=1&topicPostsPage=1")
	expect(secondPageProfile.profileTopicPosts.map(({ id }) => id)).toEqual(["post-7", "post-8"])
	expect(secondPageProfile.profileTopicPostsPage).toEqual({ page: 1, totalCount: 8 })
	expect(loadProfileSpy).toHaveBeenCalledTimes(1)
	expect(loadTopicPostCardsSpy.mock.calls[0]?.slice(0, 3)).toEqual(["person-1", false, 1])
})

test("the person's own read keeps all eight rank choices alongside the first six cards", async () => {
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	spyOn(profileReadAccess, "loadProfileReadAccess").mockResolvedValue("person")
	const profileTopicPostRankChoices = PROFILE_TOPIC_POST_IDS.map((id) => ({
		id,
		title: id,
		topicName: "Coffee",
		isTopicPublic: true,
	}))
	loadProfileSpy.mockResolvedValue({ ...PROFILE_WITH_TOPIC_POSTS, profileTopicPostRankChoices })
	const ownProfile = await readProfileRoute("/profiles/person-1/page", "person-1")
	expect(ownProfile.profileTopicPosts.map((post) => post.id)).toEqual(PROFILE_TOPIC_POST_IDS.slice(0, 6))
	expect(ownProfile.profileTopicPostsPage).toEqual({ page: 0, totalCount: 8 })
	expect(ownProfile.profileTopicPostRankChoices).toEqual(profileTopicPostRankChoices)
})

test("a visitor's later page of a profile's Topic Posts reads that page alone, and the first is the profile's copy", async () => {
	spyOn(topicUpdatesCaches, "readCachedTopicUpdates").mockResolvedValue(NEWS)
	loadProfileSpy.mockResolvedValue(PROFILE_WITH_TOPIC_POSTS)
	spyOn(profileCards, "loadProfileTopicPostCards").mockResolvedValue(SECOND_TOPIC_POSTS_PAGE)
	const response = await profilePageReadRoute.request("/profiles/person-1/topic-posts?page=1")
	expect(await response.json()).toEqual({ topicPosts: [{ id: "post-7" }, { id: "post-8" }], totalCount: 8 })

	// the first page reads the copy the later page's read filled
	const firstPageResponse = await profilePageReadRoute.request("/profiles/person-1/topic-posts?page=0")
	expect(((await firstPageResponse.json()) as { totalCount: number }).totalCount).toBe(8)
	expect(loadProfileSpy).toHaveBeenCalledTimes(1)
})

test("a later page of a person's topic cards reads one page of the kind it names, and a missing person's is not found", async () => {
	// a person whose second page of inspection cards holds one public topic they own
	spyOn(avatars, "loadUserAvatarRow").mockResolvedValue({ userId: "person-1" } as never)
	spyOn(profileReadAccess, "loadProfileReadAccess").mockResolvedValue("public")
	const loadCardRowPageSpy = spyOn(profileCards, "loadProfileTopicCardRowPage").mockResolvedValue({
		rows: [{ id: "topic-7", visibility: "public", ownerId: "person-1" }] as never,
		position: { page: 1, totalCount: 7 },
		featuredCount: 0,
	})
	spyOn(topicCards, "toTopicCards").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)

	// the page holds the card with whether its topic is public and owned, and the count of every card of the kind
	const topicCardsResponse = await profilePageReadRoute.request(
		"/profiles/person-1/topic-cards?page=1&topicKind=inspections",
	)
	expect(await topicCardsResponse.json()).toEqual({
		profileTopics: [{ id: "topic-7", isPublic: true, isOwned: true }],
		totalCount: 7,
	})
	expect(loadCardRowPageSpy.mock.calls[0]?.[0].page).toBe(1)

	// a person with no row is not found
	spyOn(avatars, "loadUserAvatarRow").mockResolvedValue(null as never)
	expect((await profilePageReadRoute.request("/profiles/missing/topic-cards?page=1")).status).toBe(404)
})

// a topic row in the topics table's column order with its id, then the whole list's counts. every other column is null
function toTopicPageRowValues(id: string, totalCount: number): unknown[] {
	return [...Object.keys(getTableColumns(topics)).map((columnKey) => (columnKey === "id" ? id : null)), totalCount, 0]
}

test("the person's own table reads fifty of seventy topics a page with the owner's columns, and a visitor's has none", async () => {
	// a person with seventy topics of their own and of their teams, of which each read returns the page it names
	spyOn(avatars, "loadUserAvatarRow").mockResolvedValue({ id: "person-1" } as never)
	spyOn(profileReadAccess, "loadProfileReadAccess").mockResolvedValue("person")
	stubConnectionPool(({ text, values }) => {
		if (!text.includes("count(*) over ()")) {
			return []
		}
		const pageOffset = / offset \$\d+$/.test(text) ? Number(values.at(-1)) : 0
		return Array.from({ length: Math.min(TOPIC_TABLE_PAGE_SIZE, 70 - pageOffset) }, (_, i) =>
			toTopicPageRowValues(`topic-${pageOffset + i}`, 70),
		)
	})

	// each table row and each owner's row by its topic's id, every topic owned by the person
	spyOn(topicTableRows, "toTopicTableRows").mockImplementation(async (topicRows) =>
		topicRows.map((topicRow) => ({ id: topicRow.id }) as never),
	)
	spyOn(activityTopics, "loadTopics").mockImplementation(async ({ topicIds }) =>
		topicIds.map((topicId) => ({ id: topicId, ownerUserId: "person-1" }) as never),
	)

	// the first page holds fifty rows with the owner's columns and counts seventy, and the second holds the rest
	const ownApp = toSignedInApp(profilePageReadRoute, "person-1")
	type ProfileTopicsResponse = { topics: { id: string }[]; ownTopics: { id: string }[] | null; totalCount: number }
	const firstPage = (await (await ownApp.request("/profiles/person-1/topics?page=0")).json()) as ProfileTopicsResponse
	expect(firstPage.topics).toHaveLength(TOPIC_TABLE_PAGE_SIZE)
	expect(firstPage.ownTopics?.map(({ id }) => id)).toEqual(Array.from({ length: 50 }, (_, i) => `topic-${i}`))
	expect(firstPage.totalCount).toBe(70)
	const secondPage = (await (await ownApp.request("/profiles/person-1/topics?page=1")).json()) as ProfileTopicsResponse
	expect(secondPage.ownTopics?.map(({ id }) => id)).toEqual(Array.from({ length: 20 }, (_, i) => `topic-${50 + i}`))

	// a visitor's page of the table has no owner's columns, and a missing person is not found
	const visitorPage = (await (
		await profilePageReadRoute.request("/profiles/person-1/topics?page=0")
	).json()) as ProfileTopicsResponse
	expect(visitorPage.ownTopics).toBeNull()
	spyOn(avatars, "loadUserAvatarRow").mockResolvedValue(null as never)
	expect((await profilePageReadRoute.request("/profiles/missing/topics?page=0")).status).toBe(404)
})
