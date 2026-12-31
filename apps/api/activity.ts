// the Activity page's payload, the user's own or, for an admin, any user's

import {
	type ActivityResponse,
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
import { desc, eq } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { loadMonthScansPage } from "./activityScans"
import { loadSentInviteCounts, loadSentInviteRowsPage } from "./activitySentInvites"
import { loadSubscriptionCounts, loadSubscriptionRowsPage, topicInviters } from "./activitySubscriptions"
import { loadOwnedTopics } from "./activityTopics"
import { isAllowed, loadUserAccess, monthlySpendDollars, userBudgetCents } from "./authorization"
import { toTeamIdentity, withAvatarVersion } from "./avatars"
import type { AppEnv } from "./currentUser"
import { loadLatestPodcastEpisodeSummaries } from "./podcast/latestPodcastEpisodes"
import { OWNER_AND_TEAM_COLUMNS, toActiveMembershipJoinCondition } from "./topic/ownerAndTeamColumns"

// the subscription row fields that the queries read, with the subscribed time as a date
export type SubscriptionRowFields = Omit<SubscriptionRow, "subscribedAt" | "latestPodcastEpisode"> & {
	subscribedAt: Date
	// the topic's image hash
	imageHash: string | null
}

// the page and order of each table on the Activity page, the first page in its own order by default
export type ActivityTables = { subscriptions?: TableQuery; invites?: TableQuery }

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
		loadOwnedTopics({ userId, signedInUserId }),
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
		topics: ownedTopics,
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

/**
 * Loads the topic invitations waiting for the user's answer, shaped as the subscription rows they will become.
 */
export async function loadInvitedTopicSubscriptions(userId: string): Promise<SubscriptionRowFields[]> {
	return (await loadPendingTopicInviteRows(userId)).subscriptions
}

/** The earliest pending invite expiry bounds the cache, including invites hidden by a newer one. */
export async function loadPendingTopicInviteRows(
	userId: string,
): Promise<{ subscriptions: SubscriptionRowFields[]; expiresAt: number | null }> {
	// the user's address, which an email invitation matches
	const userEmail = await loadUserEmail(userId)
	if (!userEmail) {
		return { subscriptions: [], expiresAt: null }
	}

	// read the sender and owner separately to match the Activity table
	const invitedRows = await db
		.select({
			inviteId: invites.id,
			topicId: topics.id,
			name: topics.name,
			...OWNER_AND_TEAM_COLUMNS,
			visibility: topics.visibility,
			imageHash: topics.imageHash,
			invitedAt: invites.invitedAt,
			expiresAt: invites.expiresAt,
			inviterUsername: topicInviters.username,
		})
		.from(invites)
		.innerJoin(topics, eq(topics.id, invites.topicId))
		.innerJoin(users, eq(users.id, topics.ownerId))
		.leftJoin(topicInviters, eq(topicInviters.id, invites.invitedByUserId))
		.leftJoin(teams, eq(teams.id, topics.teamId))
		// whether this user belongs to the owning team, which decides if a private one may be named
		.leftJoin(teamMembers, toActiveMembershipJoinCondition(userId))
		.where(toPendingTopicInviteFilter({ userId, ...userEmail }))
		.orderBy(desc(invites.invitedAt))

	// a person can hold an email invitation and a username invitation to the same topic. the newest invite is shown.
	const newestByTopic = new Map<string, (typeof invitedRows)[number]>()
	for (const row of invitedRows.toReversed()) {
		newestByTopic.set(row.topicId, row)
	}

	// show pending invites beside subscriptions until the user responds
	const subscriptions = [...newestByTopic.values()].toReversed().map((inviteRow) => ({
		topicId: inviteRow.topicId,
		name: inviteRow.name,
		imageHash: inviteRow.imageHash,
		owner: withAvatarVersion(inviteRow.owner),
		team: toTeamIdentity(inviteRow.team),
		visibility: inviteRow.visibility,
		subscribedAt: inviteRow.invitedAt,
		isActive: false,
		isEmailEnabled: false,
		inviteId: inviteRow.inviteId,
		inviterUsername: inviteRow.inviterUsername,
	}))
	const expiresAt = invitedRows.reduce<number | null>((earliest, row) => {
		return row.expiresAt ? Math.min(earliest ?? Infinity, row.expiresAt.getTime()) : earliest
	}, null)
	return { subscriptions, expiresAt }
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
	.get("/activity", async (context) => {
		// the whole page
		const activityUsers = await toActivityUsers(context)
		if (activityUsers instanceof Response) {
			return activityUsers
		}
		return context.json(await loadActivity(activityUsers.userId, activityUsers.signedInUserId))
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
