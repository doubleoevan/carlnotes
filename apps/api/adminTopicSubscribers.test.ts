// admin topic subscriber tests: the admin gate on the subtable's route, a missing topic, the offset pages that return
// every subscriber once, newest first, the sorts and which of them read every subscriber's emails, the totals that
// the default order's first page alone reads, and the follower count's rule that the list and the totals keep

import { afterEach, beforeEach, expect, test } from "bun:test"
import type { AdminTopicSubscriberPage } from "@carlnotes/contracts/admin"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toAccessRows,
} from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { adminRoute } from "./admin"
import { loadAdminTopicSubscribers } from "./adminTopicSubscribers"
import { toSignedInApp } from "./testSession"

// a topic subscriber as the stubbed database holds them: when they followed and the emails the topic sent them
type StoredSubscriber = { userId: string; followedAt: string; isEmailEnabled: boolean; emailCount: number }

// 23 subscribers in groups of four that followed at the same moment, so a page boundary falls inside a tie. every
// third one turned the topic's emails off, and the one before them received none
const STORED_SUBSCRIBERS: StoredSubscriber[] = Array.from({ length: 23 }, (_, i) => ({
	userId: `user-${String(i).padStart(2, "0")}`,
	followedAt: `2026-11-${String(1 + Math.floor(i / 4)).padStart(2, "0")}T12:00:00.000Z`,
	isEmailEnabled: i % 3 !== 0,
	emailCount: i % 3 === 2 ? 0 : i,
}))

// the subscribers newest first, then by user id, as the default order reads them
const NEWEST_FIRST_SUBSCRIBERS = STORED_SUBSCRIBERS.toSorted(
	(first, second) => second.followedAt.localeCompare(first.followedAt) || first.userId.localeCompare(second.userId),
)
const NEWEST_FIRST_USER_IDS = NEWEST_FIRST_SUBSCRIBERS.map(({ userId }) => userId)

// each test writes through an in-memory Redis
beforeEach(() => {
	stubRedisClient()
})

// put the connection pool and Redis back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
})

// the rows the subscribers route reads: the caller's access, the topic if it exists, a page in the default order at
// the read's limit and offset, the emails to the subscribers the read names, and the totals
function toSubscribersRouteRows({ text, values }: SentQuery, { isTopicFound = true } = {}): unknown[][] {
	// the totals across every subscriber
	if (text.startsWith("select count(*)")) {
		const emailOnCount = STORED_SUBSCRIBERS.filter(({ isEmailEnabled }) => isEmailEnabled).length
		const totalEmailCount = STORED_SUBSCRIBERS.reduce((sum, { emailCount }) => sum + emailCount, 0)
		return [[STORED_SUBSCRIBERS.length, emailOnCount, String(totalEmailCount)]]
	}

	// the page of subscriptions with their accounts, at the read's limit and offset, which a first page leaves out
	if (text.includes('from "subscriptions"')) {
		const subscriberPageLimit = Number(values[Number(text.match(/limit \$(\d+)/)?.[1]) - 1])
		const subscriberPageOffset = Number(values[Number(text.match(/offset \$(\d+)/)?.[1]) - 1] ?? 0)
		return NEWEST_FIRST_SUBSCRIBERS.slice(subscriberPageOffset, subscriberPageOffset + subscriberPageLimit).map(
			({ userId, followedAt, isEmailEnabled }) => [
				userId,
				`name-${userId}`,
				"generated",
				null,
				`${userId}@example.com`,
				"free",
				new Date("2026-08-01T12:00:00Z"),
				null,
				new Date(followedAt),
				isEmailEnabled,
			],
		)
	}

	// the emails to each recipient the read names, for a recipient the topic emailed
	if (text.startsWith('select "recipient_user_id"')) {
		return STORED_SUBSCRIBERS.filter(({ userId, emailCount }) => values.includes(userId) && emailCount > 0).map(
			({ userId, emailCount }) => [userId, emailCount, "2026-11-20 09:00:00+00"],
		)
	}

	// the caller's access row, and the topic's existence
	if (text.includes('from "users"')) {
		return toAccessRows(values)
	}
	return text.includes('from "topics"') && isTopicFound ? [["topic-1"]] : []
}

// read a page of topic-1's subscribers as the given user, or as a signed-out visitor for null
async function readTopicSubscribers(userId: string | null, subscribersQueryString = ""): Promise<Response> {
	const app = userId ? toSignedInApp(adminRoute, userId) : adminRoute
	return await app.request(`/admin/topics/topic-1/subscribers${subscribersQueryString}`)
}

// the subscriber page read among the queries a request sent
function findSubscriberPageQuery(sentQueries: SentQuery[]): SentQuery | undefined {
	return sentQueries.find(({ text }) => text.includes('from "subscriptions"') && !text.startsWith("select count(*)"))
}

test("a signed-out visitor gets 401 and a non-admin gets 403, and neither reads a subscriber", async () => {
	const sentQueries = stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	expect((await readTopicSubscribers(null)).status).toBe(401)
	expect((await readTopicSubscribers("user-1")).status).toBe(403)
	expect(sentQueries.some(({ text }) => text.includes('from "subscriptions"'))).toBe(false)
})

test("a missing topic is null to the read and 404 to an admin", async () => {
	stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery, { isTopicFound: false }))
	expect(await loadAdminTopicSubscribers("topic-1", { page: 0 })).toBeNull()
	expect((await readTopicSubscribers("admin-1")).status).toBe(404)
})

test("a negative page and a page size outside 1 to 100 are rejected", async () => {
	stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	for (const invalidQueryString of ["?page=-1", "?pageSize=0", "?pageSize=101"]) {
		expect((await readTopicSubscribers("admin-1", invalidQueryString)).status).toBe(400)
	}
})

test("the first page holds the newest subscribers and the totals, and counts the emails of its own subscribers", async () => {
	// one page of five, newest follow first, with the totals across every page
	const sentQueries = stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	const subscriberPageResponse = await readTopicSubscribers("admin-1", "?pageSize=5")
	expect(subscriberPageResponse.status).toBe(200)
	const subscriberPage = (await subscriberPageResponse.json()) as AdminTopicSubscriberPage
	expect(subscriberPage.subscribers.map(({ userId }) => userId)).toEqual(NEWEST_FIRST_USER_IDS.slice(0, 5))
	expect(subscriberPage.totals).toEqual({ rowCount: 23, emailOnCount: 15, totalEmailCount: 176 })

	// the page read leaves the emails out, and the emails are counted for the page's five subscribers alone
	expect(findSubscriberPageQuery(sentQueries)?.text).not.toContain("topic_email_sends")
	const sentEmailsQuery = sentQueries.find(({ text }) => text.startsWith('select "recipient_user_id"'))
	expect(sentEmailsQuery?.values.slice(1)).toEqual(NEWEST_FIRST_USER_IDS.slice(0, 5))
})

test("the pages return every subscriber once, newest first across ties, and only the first holds the totals", async () => {
	// read the five pages of five by their page numbers, in any order a page jump could ask for them
	stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	const subscriberPages: AdminTopicSubscriberPage[] = []
	for (const subscriberPageIndex of [4, 0, 2, 1, 3]) {
		const subscriberPageResponse = await readTopicSubscribers("admin-1", `?pageSize=5&page=${subscriberPageIndex}`)
		subscriberPages[subscriberPageIndex] = (await subscriberPageResponse.json()) as AdminTopicSubscriberPage
	}

	// the pages in order add up to every subscriber once, and the later pages hold no totals
	expect(subscriberPages.flatMap((subscriberPage) => subscriberPage.subscribers.map(({ userId }) => userId))).toEqual(
		NEWEST_FIRST_USER_IDS,
	)
	expect(subscriberPages.map((subscriberPage) => subscriberPage.totals === null)).toEqual([
		false,
		true,
		true,
		true,
		true,
	])
})

test("a username sort orders the page read alone, and an emailed sort reads every subscriber's emails", async () => {
	// the username sort, in either direction, before the newest follow, and its first page reads no totals
	const sentQueries = stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	const subscriberPageResponse = await readTopicSubscribers("admin-1", "?sortKey=subscriber&descending=1")
	expect(((await subscriberPageResponse.json()) as AdminTopicSubscriberPage).totals).toBeNull()
	expect(sentQueries.some(({ text }) => text.startsWith("select count(*)"))).toBe(false)
	const usernameSortText = findSubscriberPageQuery(sentQueries)?.text
	expect(usernameSortText).toContain('order by lower("users"."username") desc, "subscriptions"."created_at" desc')
	expect(usernameSortText).not.toContain("topic_email_sends")

	// the emailed and last email sorts count each subscriber's emails in the order, and an unknown key keeps the default
	for (const [sortKey, orderText] of [
		["emailed", 'order by (select count(*) from "topic_email_sends"'],
		["lastEmail", 'order by coalesce((select max("topic_email_sends"."sent_at")'],
		["unknown", 'order by "subscriptions"."created_at" desc, "subscriptions"."subscriber_user_id"'],
	]) {
		sentQueries.length = 0
		await readTopicSubscribers("admin-1", `?sortKey=${sortKey}`)
		expect(findSubscriberPageQuery(sentQueries)?.text).toContain(orderText)
	}
})

test("a subscriber's row counts the topic's emails to them, 0 for none, with iso dates and the avatar version", async () => {
	// user-02 received no email, and user-01 received one
	stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	const subscriberPage = await loadAdminTopicSubscribers("topic-1", { page: 0 })
	const subscriberRowsById = new Map(
		subscriberPage?.subscribers.map((subscriberRow) => [subscriberRow.userId, subscriberRow]),
	)
	expect(subscriberRowsById.get("user-02")).toMatchObject({ emailCount: 0, lastEmailedAt: null })
	expect(subscriberRowsById.get("user-01")).toEqual({
		userId: "user-01",
		username: "name-user-01",
		avatarVersion: null,
		email: "user-01@example.com",
		plan: "free",
		signedUpAt: "2026-08-01T12:00:00.000Z",
		lastLoginAt: null,
		subscribedAt: "2026-11-01T12:00:00.000Z",
		isEmailEnabled: true,
		emailCount: 1,
		lastEmailedAt: "2026-11-20T09:00:00.000Z",
	})
})

// the rule of the console's follower count: an active subscription that is not the topic owner's own
const COUNTED_SUBSCRIPTION_SQL = [
	'"subscriptions"."is_active" = $',
	'"subscriptions"."subscriber_user_id" is distinct from "topics"."owner_id"',
]

test("the follower list and its totals leave out the owner and an unfollowed subscription, as the count does", async () => {
	// an admin's first page, with its totals
	const sentQueries = stubConnectionPool((sentQuery) => toSubscribersRouteRows(sentQuery))
	expect((await readTopicSubscribers("admin-1")).status).toBe(200)

	// the page read and the totals read each keep only the subscriptions the count counts
	const subscriberReads = sentQueries.filter(({ text }) => text.includes('from "subscriptions"'))
	expect(subscriberReads).toHaveLength(2)
	for (const { text } of subscriberReads) {
		for (const countedSubscriptionSql of COUNTED_SUBSCRIPTION_SQL) {
			expect(text).toContain(countedSubscriptionSql)
		}
	}
})
