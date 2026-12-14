// the Activity page's payload, the user's own or, for an admin, any user's

import type { ActivityResponse, MonthlySpend, SubscriptionRow } from "@carlnotes/contracts/activity"
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import type { PodcastEpisodeSummary } from "@carlnotes/contracts/podcast"
import { db } from "@carlnotes/db"
import { loadUserEmail, toPendingTopicInviteFilter } from "@carlnotes/db/inviteFilters"
import { loadMonthlyBudgetCutoffs } from "@carlnotes/db/monthlyBudgetCutoffs"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { and, desc, eq, isNotNull, isNull, ne, or, type SQL, sql } from "drizzle-orm"
import { Hono } from "hono"
import { loadOwnedTopics } from "./activityTopics"
import { isAllowed, loadUserAccess, monthlySpendDollars, userBudgetCents } from "./authorization"
import { toProfileIdentity, toTeamIdentity, withAvatarVersion } from "./avatars"
import type { AppEnv } from "./currentUser"
import { loadLatestPodcastEpisodeSummaries } from "./podcast/latestPodcastEpisodes"

// the subscription row fields that the queries read, with the subscribed time as a date
export type SubscriptionRowFields = Omit<SubscriptionRow, "subscribedAt" | "latestPodcastEpisode"> & {
	subscribedAt: Date
	// the topic's image hash
	imageHash: string | null
}

/**
 * Assembles the user's Activity payload for the signed-in user: the user, or an admin viewing the user's activity.
 */
export async function loadActivity(userId: string, signedInUserId: string): Promise<ActivityResponse> {
	// the user's identity and this month's spend sums first, apart from the other reads. the spend meter below reads the
	// sums from the request memo
	const [[userRow]] = await Promise.all([
		db
			.select({ username: users.username, avatarSource: users.avatarSource, avatarKey: users.avatarKey })
			.from(users)
			.where(eq(users.id, userId)),
		monthlySpendDollars(userId),
	])

	// the page's other independent reads together: the spend against the budget, the subscriptions, the invitations
	// the user sent, the invitations waiting for the user, and the owned topics
	const [spendMeter, subscriptionRows, inviteRows, invitedTopicSubscriptions, ownedTopics] = await Promise.all([
		loadMonthlySpend(userId),
		loadSubscriptionRows(userId),
		loadSentInviteRows(userId),
		loadInvitedTopicSubscriptions(userId),
		loadOwnedTopics({ userId, signedInUserId }),
	])

	// the subscriptions and the pending invitations, each with the latest podcast episode that the signed-in user may
	// listen to
	const subscriptionRowFields: SubscriptionRowFields[] = [
		// convert the joined owner and team columns to their identities before the rows merge
		...subscriptionRows.map((subscriptionRow) => ({
			...subscriptionRow,
			owner: withAvatarVersion(subscriptionRow.owner),
			team: toTeamIdentity(subscriptionRow.team),
		})),
		...invitedTopicSubscriptions,
	]
	const subscriptionTopicRows = subscriptionRowFields.map((subscriptionRow) => ({
		id: subscriptionRow.topicId,
		name: subscriptionRow.name,
		ownerId: subscriptionRow.owner.userId,
		visibility: subscriptionRow.visibility,
		imageHash: subscriptionRow.imageHash,
	}))
	const subscriptionPodcastEpisodeByTopic = await loadLatestPodcastEpisodeSummaries(
		subscriptionTopicRows,
		signedInUserId,
	)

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
		subscriptions: toSubscriptionRows(subscriptionRowFields, subscriptionPodcastEpisodeByTopic),
		invites: inviteRows.map((inviteRow) => ({
			inviteId: inviteRow.inviteId,
			topicId: inviteRow.topicId ?? "",
			name: inviteRow.name,
			// the email address if the sender typed one, null on a username invitation
			inviteeEmail: inviteRow.inviteeEmail,
			invitee: toProfileIdentity(inviteRow.invitee),
			invitedAt: inviteRow.invitedAt.toISOString(),
			subscribedAt: inviteRow.subscribedAt?.toISOString() ?? null,
		})),
	}
}

// a user's identity columns as a joined read returns them, before the avatar key becomes a version
type UserIdentityColumns = {
	userId: string
	username: (typeof users.$inferSelect)["username"]
	avatarSource: (typeof users.$inferSelect)["avatarSource"]
	avatarKey: (typeof users.$inferSelect)["avatarKey"]
}

// a subscription on a topic the user does not own, with its owner's and its team's joined columns
type SubscriptionJoinRow = {
	topicId: string
	name: string
	owner: UserIdentityColumns
	team: Parameters<typeof toTeamIdentity>[0]
	visibility: (typeof topics.$inferSelect)["visibility"]
	imageHash: (typeof topics.$inferSelect)["imageHash"]
	// the subscription's own columns, with no invite id
	subscribedAt: Date
	isActive: boolean
	isEmailEnabled: boolean
	inviteId: string | null
}

// the owner's and the owning team's columns that a subscription row and a pending invitation row both select
const OWNER_AND_TEAM_COLUMNS = {
	owner: {
		userId: users.id,
		username: users.username,
		avatarSource: users.avatarSource,
		avatarKey: users.avatarKey,
	},
	team: {
		teamId: teams.id,
		name: teams.name,
		avatarKey: teams.avatarKey,
		isPublic: teams.isPublic,
		memberUserId: teamMembers.userId,
	},
}

// the join condition that matches the user's team_members row in the owning team only while the user is an
// active member
function toActiveMembershipJoinCondition(userId: string): SQL | undefined {
	return and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, userId), eq(teamMembers.isActive, true))
}

// the user's subscriptions on topics they do not own, both active and inactive alike
function loadSubscriptionRows(userId: string): Promise<SubscriptionJoinRow[]> {
	return (
		db
			.select({
				topicId: topics.id,
				name: topics.name,
				...OWNER_AND_TEAM_COLUMNS,
				visibility: topics.visibility,
				imageHash: topics.imageHash,
				subscribedAt: subscriptions.createdAt,
				isActive: subscriptions.isActive,
				isEmailEnabled: subscriptions.isEmailEnabled,
				// the subscription's own columns, with no invite id
				inviteId: sql<string | null>`null`,
			})
			.from(subscriptions)
			.innerJoin(topics, eq(subscriptions.topicId, topics.id))
			.innerJoin(users, eq(topics.ownerId, users.id))
			.leftJoin(teams, eq(teams.id, topics.teamId))
			// whether this user belongs to the owning team, which decides if a private one may be named
			.leftJoin(teamMembers, toActiveMembershipJoinCondition(userId))
			.where(and(ne(topics.ownerId, userId), eq(subscriptions.subscriberUserId, userId)))
	)
}

// an invitation the user sent, with the invitee's account if there is one and the time they subscribed
type SentInviteRow = {
	inviteId: string
	topicId: (typeof invites.$inferSelect)["topicId"]
	name: string
	inviteeEmail: (typeof invites.$inferSelect)["email"]
	invitedAt: (typeof invites.$inferSelect)["invitedAt"]
	// the time the invitee subscribed, and their account, both null until there is one
	subscribedAt: Date | null
	invitee: UserIdentityColumns | null
}

// the invitations the user sent on their own topics, and whether each invitee subscribed
function loadSentInviteRows(userId: string): Promise<SentInviteRow[]> {
	return db
		.select({
			inviteId: invites.id,
			topicId: invites.topicId,
			name: topics.name,
			inviteeEmail: invites.email,
			invitedAt: invites.invitedAt,
			subscribedAt: subscriptions.createdAt,
			// the invitee's account, null until the invitation names or resolves to one
			invitee: {
				userId: users.id,
				username: users.username,
				avatarSource: users.avatarSource,
				avatarKey: users.avatarKey,
			},
		})
		.from(invites)
		.innerJoin(topics, eq(invites.topicId, topics.id))
		.leftJoin(
			users,
			or(eq(users.id, invites.invitedUserId), and(isNull(invites.invitedUserId), eq(users.email, invites.email))),
		)
		.leftJoin(
			subscriptions,
			and(
				eq(subscriptions.topicId, invites.topicId),
				eq(subscriptions.subscriberUserId, users.id),
				eq(subscriptions.isActive, true),
			),
		)
		.where(
			// user invites, matched by email or by account, and invite links left out. declined rows are stored but hidden here
			and(
				eq(topics.ownerId, userId),
				or(isNotNull(invites.email), isNotNull(invites.invitedUserId)),
				isNull(invites.declinedAt),
			),
		)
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

	// the pending invitations, each with the topic it opens and the owner who sent it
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
		})
		.from(invites)
		.innerJoin(topics, eq(topics.id, invites.topicId))
		.innerJoin(users, eq(users.id, topics.ownerId))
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

// the activity page route. an admin may name another user to read, and everyone else reads themselves
export const activityRoute = new Hono<AppEnv>().get("/activity", async (context) => {
	// reject a signed-out visitor
	const user = context.get("user")
	if (!user) {
		return context.json({ error: "unauthorized" }, 401)
	}

	// without the userId param, the user loads their own activity
	const requestedUserId = context.req.query("userId")
	if (!requestedUserId || requestedUserId === user.id) {
		return context.json(await loadActivity(user.id, user.id))
	}

	// viewing another user's activity requires the admin:console permission. anyone else reads it as missing
	if (!(await isAllowed(user.id, "admin:console"))) {
		return context.json({ error: "not found" }, 404)
	}

	// show the target user's activity, or nothing if no such user exists
	const [targetUser] = await db.select({ id: users.id }).from(users).where(eq(users.id, requestedUserId))
	return targetUser
		? context.json(await loadActivity(targetUser.id, user.id))
		: context.json({ error: "not found" }, 404)
})
