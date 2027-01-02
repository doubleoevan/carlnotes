// activity tests for the payload assembly, the pending invitations an unverified address never matches, and the 404 a
// non-admin gets for another user's activity
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { toTopicInviteBadge } from "@carlnotes/contracts/activity"
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import {
	FREE_USER_ACCESS_ROW,
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toNamedRow,
} from "@carlnotes/db/connectionPoolStub"
import { activityRoute, loadActivity, loadInvitedTopicSubscriptions, toSubscriptionRows } from "./activity"
import { toCents } from "./activityScans"
import { loadOwnedTopics, loadTopics, toActivityTopics } from "./activityTopics"
import { toSignedInApp } from "./testSession"
import * as topicOwners from "./topic/topicOwners"

// the owner every owned topic row names
const OWNER = { userId: "owner-1", username: "owner", avatarSource: "generated", avatarVersion: null }

// put the connection pool's own query and the spies back after each test
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// scans.cost is a numeric dollars string, converted once for every spend figure on the page
test("toCents converts the dollars string and zeroes malformed values", () => {
	expect(toCents("0.123456")).toBe(12)
	expect(toCents("1.20")).toBe(120)
	expect(toCents(null)).toBe(0)
	expect(toCents("not a number")).toBe(0)
})

// each owned topic includes its month scan totals, its month cost, and subtable rows
test("toActivityTopics groups the newest scans per topic and shows the month's totals and cost", () => {
	const topicRows = [
		{
			id: "t1",
			ownerId: "owner-1",
			owner: OWNER,
			team: null,
			name: "Agents",
			visibility: "public" as const,
			frequency: "daily" as const,
			createdAt: new Date("2026-07-01T00:00:00Z"),
			updatedAt: new Date("2026-07-20T00:00:00Z"),
			monthCostDollars: "0.35",
		},
		{
			id: "t2",
			ownerId: "owner-1",
			owner: OWNER,
			team: null,
			name: "Quiet",
			visibility: "private" as const,
			frequency: "weekly" as const,
			createdAt: new Date("2026-07-02T00:00:00Z"),
			updatedAt: new Date("2026-07-02T00:00:00Z"),
			monthCostDollars: "0",
		},
	]
	const scanRows = [
		{
			id: "s1",
			topicId: "t1",
			status: "succeeded" as const,
			error: null,
			startedAt: new Date("2026-07-21T00:00:00Z"),
			finishedAt: new Date("2026-07-21T00:02:00Z"),
			stoppedAt: null,
			foundCount: 12,
			keptCount: 3,
			costDollars: "0.10",
			scanSummary: "Found a few things.",
		},
		// a still-running scan has no finish time or recap yet
		{
			id: "s2",
			topicId: "t1",
			status: "running" as const,
			error: null,
			startedAt: new Date("2026-07-22T00:00:00Z"),
			finishedAt: null,
			stoppedAt: null,
			foundCount: 4,
			keptCount: 1,
			costDollars: "0.25",
			scanSummary: null,
		},
	]
	// only the first topic has subscribers, so the second proves a missing count reads as zero
	const [agents, quiet] = toActivityTopics({
		topicRows,
		scanRows,
		scanTotalsByTopic: new Map([["t1", { scanCount: 60, foundCount: 700, keptCount: 90 }]]),
		subscriberCountByTopic: new Map([["t1", 3]]),
	})

	// the topic's figures count every scan of the month, past the newest ones the row holds, and its cost is the cost read
	// every page shares
	expect(agents?.monthScanCount).toBe(60)
	expect(agents?.monthFoundCount).toBe(700)
	expect(agents?.monthKeptCount).toBe(90)
	expect(agents?.subscriberCount).toBe(3)
	expect(quiet?.subscriberCount).toBe(0)
	expect(agents?.monthCostCents).toBe(35)
	expect(agents?.scans.map((scan) => scan.costCents)).toEqual([10, 25])
	expect(agents?.scans.map((scan) => scan.foundCount)).toEqual([12, 4])

	// finishedAt converts to an iso string when it's set and passes null through otherwise
	expect(agents?.scans[0]?.finishedAt).toBe("2026-07-21T00:02:00.000Z")
	expect(agents?.scans[1]?.finishedAt).toBeNull()

	// a topic with no scans this month still appears, with zeroes
	expect(quiet?.monthScanCount).toBe(0)
	expect(quiet?.monthCostCents).toBe(0)
	expect(quiet?.scans).toEqual([])
})

// the topics table's own frequency is an unused default for an inspection topic
test("loadTopics reads how often an inspection topic's inspections run, and nothing more for a scan topic", async () => {
	const topicIds = ["scan-topic", "inspection-topic"]
	spyOn(topicOwners, "loadTopicOwners").mockResolvedValue(
		new Map(topicIds.map((topicId) => [topicId, { owner: OWNER, team: null }])),
	)
	stubConnectionPool(({ text }) => {
		// the inspection topic's repository, which its owner's plan inspects each month
		if (text.includes('from "topic_repositories"')) {
			return [toNamedRow(text, { topic_id: "inspection-topic", inspection_kind: "performance", plan: "enterprise" })]
		}
		// both topics' rows, and nothing for every other query
		const topicRow = {
			frequency: "daily",
			created_at: "2026-07-01 00:00:00+00",
			updated_at: "2026-07-01 00:00:00+00",
		}
		return text.includes('"image_hash"') ? topicIds.map((id) => toNamedRow(text, { ...topicRow, id })) : []
	})
	const ownerTopics = await loadTopics({ topicIds, signedInUserId: "owner-1" })
	expect(ownerTopics.map(({ id, inspectionFrequency }) => [id, inspectionFrequency])).toEqual([
		["scan-topic", undefined],
		["inspection-topic", "monthly"],
	])
})

// a subscription row for one topic, or the pending invitation that stands in for one
function subscriptionRow(topicId: string): Parameters<typeof toSubscriptionRows>[0][number] {
	return {
		topicId,
		name: `topic ${topicId}`,
		imageHash: null,
		owner: { userId: "owner-1", username: "Owner", avatarSource: null, avatarVersion: null },
		team: null,
		visibility: "public",
		subscribedAt: new Date("2026-07-01T00:00:00Z"),
		isActive: true,
		isEmailEnabled: true,
		inviteId: null,
	}
}

// the dates serialize to strings for a JSON payload
test("toSubscriptionRows serializes the subscribed date", () => {
	const [row] = toSubscriptionRows([subscriptionRow("t1")])
	expect(row?.subscribedAt).toBe("2026-07-01T00:00:00.000Z")
})

// an owned topic row with no scans this month
function ownedTopicRow(topicId: string): Parameters<typeof toActivityTopics>[0]["topicRows"][number] {
	return {
		id: topicId,
		ownerId: "owner-1",
		owner: OWNER,
		team: null,
		name: `topic ${topicId}`,
		visibility: "public",
		frequency: "weekly",
		createdAt: new Date("2026-07-01T00:00:00Z"),
		updatedAt: new Date("2026-07-01T00:00:00Z"),
		monthCostDollars: "0",
	}
}

// the latest podcast episode passes through to its topic's row, and a topic without one reads null
test("toActivityTopics and toSubscriptionRows include each topic's latest podcast episode", () => {
	const podcastEpisode = { id: "podcast-episode-1", episodeNumber: 3 } as PodcastEpisodeSummary
	const latestPodcastEpisodeByTopic = new Map([["t1", podcastEpisode]])

	// an owned topic with a podcast episode and one without
	const [ownedTopicWithEpisode, ownedTopicWithoutEpisode] = toActivityTopics({
		topicRows: [ownedTopicRow("t1"), ownedTopicRow("t2")],
		scanRows: [],
		scanTotalsByTopic: new Map(),
		subscriberCountByTopic: new Map(),
		latestPodcastEpisodeByTopic,
	})
	expect(ownedTopicWithEpisode?.latestPodcastEpisode).toBe(podcastEpisode)
	expect(ownedTopicWithoutEpisode?.latestPodcastEpisode).toBeNull()

	// a subscription with a podcast episode and one without
	const [subscriptionWithEpisode, subscriptionWithoutEpisode] = toSubscriptionRows(
		[subscriptionRow("t1"), subscriptionRow("t2")],
		latestPodcastEpisodeByTopic,
	)
	expect(subscriptionWithEpisode?.latestPodcastEpisode).toBe(podcastEpisode)
	expect(subscriptionWithoutEpisode?.latestPodcastEpisode).toBeNull()
})

// the invites query the pending invitations read sends for a user whose address is verified or not, with the user's
// row as the one query result
async function readPendingInvitationsQuery(isEmailVerified: boolean): Promise<SentQuery | undefined> {
	const sentQueries = stubConnectionPool(({ text }) =>
		text.includes('"email_verified"') ? [["someone@example.com", isEmailVerified]] : [],
	)
	await loadInvitedTopicSubscriptions("user-1")
	return sentQueries.find(({ text }) => text.includes('from "invites"'))
}

// an unverified address matches no email invitation, and a username invitation still names the account
test("loadInvitedTopicSubscriptions matches an email invitation only for a verified address", async () => {
	// a verified address matches the invitations sent to it
	expect((await readPendingInvitationsQuery(true))?.values).toContain("someone@example.com")

	// an unverified address matches none, and a username invitation still names the account
	const unverifiedQuery = await readPendingInvitationsQuery(false)
	expect(unverifiedQuery?.values).not.toContain("someone@example.com")
	expect(unverifiedQuery?.text).toContain('"invites"."email" is null')
})

// the owner's and the owning team's columns, in the order that the subscriptions query and the invites query select
// them. topic-public has a public team, and topic-private a private team that names user-1 as an active member only
// if memberUserId is set
function toOwnerAndTeamColumns(topicId: string, memberUserId: string | null): unknown[] {
	const ownerColumns = ["owner-1", "owner", "generated", null]
	return topicId === "topic-public"
		? [...ownerColumns, "team-public", "Roasters", "teams/team-public/v1.png", true, null]
		: [...ownerColumns, "team-private", "Back room", null, false, memberUserId]
}

// one page of the followed topics, with a subscription's row and a pending invitation's, and every other query empty
// but the user's verified address
function stubSubscriptionAndInviteRows(memberUserId: string | null): SentQuery[] {
	return stubConnectionPool(({ text }) => {
		// the user's verified address, which the pending invitations read needs
		if (text.includes('"email_verified"')) {
			return [["someone@example.com", true]]
		}
		if (!text.includes('"subscribed_and_invited_topics" inner join "topics"')) {
			return []
		}
		// a subscription to the public team's topic, and a pending invitation to the private team's
		const subscribedColumns = ["public", null, "2026-07-02 00:00:00+00", true, true, null, null]
		const invitedColumns = ["private", null, "2026-07-01 00:00:00+00", false, false, "invite-1", "sender"]
		return [
			["topic-public", "Espresso", ...toOwnerAndTeamColumns("topic-public", memberUserId), ...subscribedColumns],
			["topic-private", "Pour over", ...toOwnerAndTeamColumns("topic-private", memberUserId), ...invitedColumns],
		]
	})
}

test("Activity and the badge poll credit the invitation sender and keep the Topic owner as the byline", async () => {
	// check both reads against the recorded sender
	const badgeQuery = await readPendingInvitationsQuery(true)
	expect(badgeQuery?.text).toContain('"topic_inviters"."id" = "invite_page"."invited_by_user_id"')
	expect(badgeQuery?.text).toContain('distinct on ("invites"."topic_id")')
	expect(badgeQuery?.values).toContain(51)
	const activityQueries = stubSubscriptionAndInviteRows(null)
	const { subscriptions } = await loadActivity("user-1", "user-1")
	expect(activityQueries.some(({ text }) => text.includes('"topic_inviters"."id" = "invited_by_user_id"'))).toBe(true)

	// distinguish the invitation sender from the Topic owner
	const invitedTopic = subscriptions.find((subscription) => subscription.inviteId)
	if (!invitedTopic) {
		throw new Error("Missing pending invitation")
	}
	expect(invitedTopic.owner.username).toBe("owner")
	expect(toTopicInviteBadge(invitedTopic)?.inviterUsername).toBe("sender")

	// keep account closures and cached rows distinct
	expect(toTopicInviteBadge({ ...invitedTopic, inviterUsername: null })?.inviterUsername).toBe("Someone")
	expect(toTopicInviteBadge({ ...invitedTopic, inviterUsername: undefined })?.inviterUsername).toBe("owner")
	expect(toTopicInviteBadge({ ...invitedTopic, inviteId: null })).toBeNull()
})

// a subscription and a pending invitation name a public team to anyone and a private team to its active members alone
test("loadActivity names a private team on a subscription row only for its active members", async () => {
	// a non-member of the private team sees its invitation with no team
	stubSubscriptionAndInviteRows(null)
	const nonMemberActivity = await loadActivity("user-1", "user-1")
	expect(nonMemberActivity.subscriptions.map(({ topicId, team }) => ({ topicId, team }))).toEqual([
		{ topicId: "topic-public", team: { teamId: "team-public", name: "Roasters", avatarVersion: "v1" } },
		{ topicId: "topic-private", team: null },
	])

	// an active member sees the private team, and the query joins the membership on the user's active row
	const sentQueries = stubSubscriptionAndInviteRows("user-1")
	const memberActivity = await loadActivity("user-1", "user-1")
	expect(memberActivity.subscriptions.map(({ topicId, team }) => ({ topicId, team }))).toEqual([
		{ topicId: "topic-public", team: { teamId: "team-public", name: "Roasters", avatarVersion: "v1" } },
		{ topicId: "topic-private", team: { teamId: "team-private", name: "Back room", avatarVersion: null } },
	])
	const membershipJoin =
		'left join "team_members" on ("team_members"."team_id" = "teams"."id" and "team_members"."user_id" = $'
	expect(sentQueries.filter(({ text }) => text.includes(membershipJoin))).toHaveLength(1)
})

// another user's activity is a private read, so a non-admin reads it as missing
test("a non-admin asking for another user's activity gets a 404", async () => {
	stubConnectionPool(() => [FREE_USER_ACCESS_ROW])
	const response = await toSignedInApp(activityRoute, "user-1").request("/activity?userId=user-2")
	expect(response.status).toBe(404)
	expect(await response.json()).toEqual({ error: "not found" })
})

test("an empty owner page stops after counting and selecting the keys", async () => {
	// keep the Activity limit even when an internal admin caller asks for more
	const queries = stubConnectionPool(({ text }) => (text.includes("count(*)") ? [["0"]] : []))
	const cursor = { at: "2026-08-01T00:00:00.123456Z", id: "last" }
	const page = await loadOwnedTopics({
		userId: "owner",
		signedInUserId: "admin",
		cursor,
		adminTable: { pageSize: 500 },
	})
	expect(page.topics).toEqual([])
	expect(page.nextCursor).toBeNull()
	expect(queries).toHaveLength(2)

	// retain every fractional digit in the seek predicate
	const keys = queries.find((query) => query.text.includes("order by"))
	expect(keys?.values).toContain(cursor.at)
	expect(keys?.values).toContain(51)
	expect(keys?.text).not.toContain("scans")
})

// a table's page asks the database for that page alone, in the table's order
test("an Activity table's page is ordered and limited in the query", async () => {
	const sentQueries = stubConnectionPool(() => [])
	const activityApp = toSignedInApp(activityRoute, "user-1")
	const tableQueryString = "page=2&pageSize=10&sortKey=name&descending=1"

	// the followed topics and the sent invites each read ten rows past the first twenty
	expect(await (await activityApp.request(`/activity/subscriptions?${tableQueryString}`)).json()).toEqual({
		subscriptions: [],
	})
	expect(await (await activityApp.request("/activity/invites?page=2&pageSize=10")).json()).toEqual({ invites: [] })
	const pageQueries = sentQueries.filter(({ text }) => text.includes(" limit $"))
	expect(pageQueries.map(({ values }) => values.slice(-2))).toEqual([
		[10, 20],
		[10, 20],
	])
	expect(pageQueries[0]?.text).toContain('order by lower("topics"."name" collate "und-x-icu") desc')
})

// what a scan cost is the owner's and an admin's to read
test("a topic's month scans are missing to anyone but its owner and an admin", async () => {
	stubConnectionPool(({ text }) => (text.includes('from "topics"') ? [["owner-1"]] : [FREE_USER_ACCESS_ROW]))
	const response = await toSignedInApp(activityRoute, "user-1").request("/activity/topics/topic-1/scans")
	expect(response.status).toBe(404)
})
