// the Activity page's payload, the user's own or, for an admin, any user's

import {
	ACTIVITY_TABLE_PAGE_SIZE,
	type ActivityResponse,
	activityQuery,
	activityTableQuery,
	type MonthlySpend,
	type SubscriptionRow,
} from "@carlnotes/contracts/activity"
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { type TableQuery, tableQuery } from "@carlnotes/contracts/pagination"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { loadUserEmail, toPendingTopicInviteFilter } from "@carlnotes/db/inviteFilters"
import { loadMonthlyBudgetCutoffs } from "@carlnotes/db/monthlyBudgetCutoffs"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { zValidator } from "@hono/zod-validator"
import { countDistinct, desc, eq, min, type SQL } from "drizzle-orm"
import { type Context, Hono } from "hono"
import type { z } from "zod"
import { loadMonthScansPage } from "./activityScans"
import { loadSentInviteCounts, loadSentInviteRowsPage } from "./activitySentInvites"
import {
	loadSubscriptionCounts,
	loadSubscriptionRowsPage,
	newestTopicInvites,
	topicInviters,
} from "./activitySubscriptions"
import { loadOwnedTopics } from "./activityTopics"
import { isAllowed, loadUserAccess, monthlySpendDollars, userBudgetCents } from "./authorization"
import { toTeamIdentity, withAvatarVersion } from "./avatars"
import type { AppEnv } from "./currentUser"
import {
	parseJsonCursor,
	timedRowCursor,
	toCursorTimestamp,
	toJsonCursor,
	toTimedRowCursorFilter,
	toTimedRowPage,
} from "./cursors"
import { loadLatestPodcastEpisodeSummaries } from "./podcast/latestPodcastEpisodes"
import { OWNER_AND_TEAM_COLUMNS, toActiveMembershipJoinCondition } from "./topic/ownerAndTeamColumns"

// the subscription row fields that the queries read, with the subscribed time as a date
export type SubscriptionRowFields = Omit<SubscriptionRow, "subscribedAt" | "latestPodcastEpisode"> & {
	subscribedAt: Date
	// the topic's image hash
	imageHash: string | null
}

// the page and order of each table on the Activity page, the first page in its own order by default
export type ActivityTables = {
	subscriptions?: TableQuery
	invites?: TableQuery
	topicsCursor?: z.infer<typeof timedRowCursor>
}

/**
 * Assembles the user's Activity payload for the signed-in user: the user, or an admin viewing the user's activity.
 */
export async function loadActivity(
	userId: string,
	signedInUserId: string,
	tables: ActivityTables = {},
): Promise<ActivityResponse> {
	// the user's identity and this month's spend sums first, apart from the other reads. the spend meter below reads the
	// sums from the request memo
	const [[userRow]] = await Promise.all([
		db
			.select({ username: users.username, avatarSource: users.avatarSource, avatarKey: users.avatarKey })
			.from(users)
			.where(eq(users.id, userId)),
		monthlySpendDollars(userId),
	])

	// the page's other independent reads together: the spend against the budget, one page of the followed topics with
	// the invitations waiting for the user, one page of the invitations the user sent, their counts, and the owned topics
	const [spendMeter, subscriptions, subscriptionCounts, sentInvites, inviteCounts, ownedTopics] = await Promise.all([
		loadMonthlySpend(userId),
		loadSubscriptionsPage({ userId, signedInUserId, table: tables.subscriptions }),
		loadSubscriptionCounts(userId),
		loadSentInviteRowsPage(userId, tables.invites),
		loadSentInviteCounts(userId),
		loadOwnedTopics({ userId, signedInUserId, cursor: tables.topicsCursor }),
	])

	return {
		// whose activity this is, for the page's profile link
		user: {
			userId,
			username: userRow?.username ?? "",
			avatarSource: userRow?.avatarSource ?? null,
			avatarVersion: toAvatarVersion(userRow ?? {}),
		},
		...spendMeter,
		topics: ownedTopics.topics,
		topicsNextCursor: ownedTopics.nextCursor,
		topicCount: ownedTopics.totalCount,
		subscriptions,
		subscriptionCounts,
		invites: sentInvites,
		inviteCounts,
	}
}

// the user whose followed topics to load, the signed-in user viewing them, and the page and order the table asks for
type LoadSubscriptionsPageOptions = { userId: string; signedInUserId: string; table?: TableQuery }

// one page of the followed topics and pending invitations, each with the latest podcast episode that the signed-in user
// may listen to
async function loadSubscriptionsPage({
	userId,
	signedInUserId,
	table,
}: LoadSubscriptionsPageOptions): Promise<SubscriptionRow[]> {
	// read the page's rows, then the latest podcast episodes of the page's topics
	const subscriptionRows = await loadSubscriptionRowsPage(userId, table)
	const topicRows = subscriptionRows.map((subscriptionRow) => ({
		id: subscriptionRow.topicId,
		name: subscriptionRow.name,
		ownerId: subscriptionRow.owner.userId,
		visibility: subscriptionRow.visibility,
		imageHash: subscriptionRow.imageHash,
	}))
	const latestPodcastEpisodeByTopic = await loadLatestPodcastEpisodeSummaries(topicRows, signedInUserId)
	return toSubscriptionRows(subscriptionRows, latestPodcastEpisodeByTopic)
}

/**
 * Loads this month's spend divided into what produced it, the user's monthly budget, and its cutoffs. An Inspection's
 * podcast episode and topic video count as podcast episode spend, and its Inspection as inspection spend.
 */
export async function loadMonthlySpend(userId: string): Promise<MonthlySpend> {
	// the budget inputs from the user's access, which the cutoffs read too, the month's spend, and the cutoffs
	const [userAccess, monthlySpend, monthlyBudgetCutoffs] = await Promise.all([
		loadUserAccess(userId),
		monthlySpendDollars(userId),
		loadMonthlyBudgetCutoffs(userId),
	])
	return {
		scanSpendCents: toCentsFromDollars(monthlySpend.scanDollars),
		chatSpendCents: toCentsFromDollars(monthlySpend.chatDollars),
		podcastEpisodeSpendCents: toCentsFromDollars(monthlySpend.podcastEpisodeDollars),
		inspectionSpendCents: toCentsFromDollars(monthlySpend.inspectionDollars),
		budgetCents: userBudgetCents(userAccess),
		monthlyBudgetCutoffs,
	}
}

type TopicInviteCursor = z.infer<typeof timedRowCursor>
type InvitedTopicPage = {
	subscriptions: (SubscriptionRowFields & { cursor: string })[]
	totalCount: number
	nextCursor: string | null
	expiresAt: number | null
}

/**
 * Reads one page of distinct Topic invitations and the earliest expiry across all pending invitations.
 */
export async function loadInvitedTopicSubscriptions(
	userId: string,
	cursor: TopicInviteCursor | null = null,
): Promise<InvitedTopicPage> {
	// match email invitations only for verified recipients
	const userEmail = await loadUserEmail(userId)
	if (!userEmail) {
		return { subscriptions: [], totalCount: 0, nextCursor: null, expiresAt: null }
	}

	// include older invitations and other pages in the cache deadline
	const inviteFilter = toPendingTopicInviteFilter({ userId, ...userEmail })
	const [inviteRows, [totals]] = await Promise.all([
		loadPendingTopicInviteRows({ userId, inviteFilter, cursor }),
		db
			.select({ totalCount: countDistinct(invites.topicId), expiresAt: min(invites.expiresAt) })
			.from(invites)
			.where(inviteFilter),
	])

	// keep the exact time on each row in case the MCP character limit ends the page early
	const { pageRows, nextCursor } = toTimedRowPage({ pageRowsPlusOne: inviteRows, pageSize: ACTIVITY_TABLE_PAGE_SIZE })
	const subscriptions = pageRows.map(({ id, at, owner, team, ...inviteRow }) => ({
		...inviteRow,
		inviteId: id,
		cursor: toJsonCursor({ at, id }),
		owner: withAvatarVersion(owner),
		team: toTeamIdentity(team),
		isActive: false,
		isEmailEnabled: false,
	}))
	return {
		subscriptions,
		nextCursor,
		totalCount: totals?.totalCount ?? 0,
		expiresAt: totals?.expiresAt?.getTime() ?? null,
	}
}

type LoadPendingTopicInviteRowsOptions = {
	userId: string
	inviteFilter: SQL | undefined
	cursor: TopicInviteCursor | null
}

// page the invitation keys before joining the Topic, owner, sender and team
function loadPendingTopicInviteRows({ userId, inviteFilter, cursor }: LoadPendingTopicInviteRowsOptions) {
	const latestInvitesByTopic = newestTopicInvites(inviteFilter)
	const invitePage = db
		.select()
		.from(latestInvitesByTopic)
		.where(
			toTimedRowCursorFilter({
				timedRowCursor: cursor,
				timeColumn: latestInvitesByTopic.subscribedAt,
				idColumn: latestInvitesByTopic.inviteId,
				direction: "before",
			}),
		)
		.orderBy(desc(latestInvitesByTopic.subscribedAt), desc(latestInvitesByTopic.inviteId))
		.limit(ACTIVITY_TABLE_PAGE_SIZE + 1)
		.as("invite_page")

	// preserve the page order and hide private teams from nonmembers
	return (
		db
			.select({
				id: invitePage.inviteId,
				at: toCursorTimestamp(invitePage.subscribedAt),
				subscribedAt: invitePage.subscribedAt,
				topicId: topics.id,
				name: topics.name,
				...OWNER_AND_TEAM_COLUMNS,
				visibility: topics.visibility,
				imageHash: topics.imageHash,
				inviterUsername: topicInviters.username,
			})
			.from(invitePage)
			.innerJoin(topics, eq(topics.id, invitePage.topicId))
			.innerJoin(users, eq(users.id, topics.ownerId))
			.leftJoin(topicInviters, eq(topicInviters.id, invitePage.invitedByUserId))
			// check the recipient’s membership before naming a private team
			.leftJoin(teams, eq(teams.id, topics.teamId))
			.leftJoin(teamMembers, toActiveMembershipJoinCondition(userId))
			.orderBy(desc(invitePage.subscribedAt), desc(invitePage.inviteId))
	)
}

/**
 * The subscription rows with subscribedAt as the iso string the payload sends, and each topic's latest podcast episode.
 */
export function toSubscriptionRows(
	subscriptionRows: SubscriptionRowFields[],
	latestPodcastEpisodeByTopic: Map<string, PodcastEpisodeSummary> = new Map(),
): SubscriptionRow[] {
	// keep the image hash off the row
	return subscriptionRows.map(({ imageHash: _imageHash, ...subscriptionRow }) => ({
		...subscriptionRow,
		subscribedAt: subscriptionRow.subscribedAt.toISOString(),
		latestPodcastEpisode: latestPodcastEpisodeByTopic.get(subscriptionRow.topicId) ?? null,
	}))
}

// the activity page routes: the page's read, and one page of each of its tables in the order the table asks for. an
// admin may name another user to read, and everyone else reads themselves
export const activityRoute = new Hono<AppEnv>()
	.get("/activity", zValidator("query", activityQuery), async (context) => {
		// the whole page
		const activityUsers = await toActivityUsers(context)
		if (activityUsers instanceof Response) {
			return activityUsers
		}
		// validate the page boundary before reading any owned Topics
		const { topicsCursor } = context.req.valid("query")
		const cursor = topicsCursor ? parseJsonCursor(timedRowCursor, topicsCursor) : null
		if (topicsCursor && !cursor) {
			return context.json({ error: "invalid cursor" }, 400)
		}
		return context.json(
			await loadActivity(activityUsers.userId, activityUsers.signedInUserId, { topicsCursor: cursor ?? undefined }),
		)
	})
	.get("/activity/subscriptions", zValidator("query", activityTableQuery), async (context) => {
		// one page of the followed topics
		const activityUsers = await toActivityUsers(context)
		if (activityUsers instanceof Response) {
			return activityUsers
		}
		const table = context.req.valid("query")
		return context.json({ subscriptions: await loadSubscriptionsPage({ ...activityUsers, table }) })
	})
	.get("/activity/invites", zValidator("query", activityTableQuery), async (context) => {
		// one page of the sent topic invites
		const activityUsers = await toActivityUsers(context)
		if (activityUsers instanceof Response) {
			return activityUsers
		}
		return context.json({ invites: await loadSentInviteRowsPage(activityUsers.userId, context.req.valid("query")) })
	})
	.get("/activity/topics/:id/scans", zValidator("query", tableQuery), async (context) => {
		// reject a signed-out visitor
		const user = context.get("user")
		if (!user) {
			return context.json({ error: "unauthorized" }, 401)
		}

		// only the topic's owner and an admin see what its scans cost. anyone else reads it as missing
		const topicId = context.req.param("id")
		const [topicRow] = await db.select({ ownerId: topics.ownerId }).from(topics).where(eq(topics.id, topicId))
		if (!topicRow || (topicRow.ownerId !== user.id && !(await isAllowed(user.id, "admin:console")))) {
			return context.json({ error: "not found" }, 404)
		}
		return context.json({ scans: await loadMonthScansPage(topicId, context.req.valid("query")) })
	})

// the user whose activity a request reads and the signed-in user reading it, or the response that rejects the request
async function toActivityUsers(
	context: Context<AppEnv>,
): Promise<{ userId: string; signedInUserId: string } | Response> {
	// reject a signed-out visitor
	const user = context.get("user")
	if (!user) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// without the userId param, the user loads their own activity
	const requestedUserId = context.req.query("userId")
	if (!requestedUserId || requestedUserId === user.id) {
		return { userId: user.id, signedInUserId: user.id }
	}

	// viewing another user's activity requires the admin:console permission. anyone else reads it as missing
	if (!(await isAllowed(user.id, "admin:console"))) {
		return context.json({ error: "not found" }, 404)
	}

	// show the requested user's activity, or nothing if no such user exists
	const [requestedUser] = await db.select({ id: users.id }).from(users).where(eq(users.id, requestedUserId))
	return requestedUser
		? { userId: requestedUser.id, signedInUserId: user.id }
		: context.json({ error: "not found" }, 404)
}
