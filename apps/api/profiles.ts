// the public profile: who a username belongs to, and the Topics they own.

import type { OwnerTopic } from "@carlnotes/contracts/activity"
import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import type { CardsPagePosition } from "@carlnotes/contracts/cardPages"
import type { ProfileResponse, ProfileTopicsPage } from "@carlnotes/contracts/profilePage"
import { profileTeamStatusesQuery, profileTeamsQuery, profileWithTeamsQuery } from "@carlnotes/contracts/profiles"
import { SEARCH_MIN_CHARS, type UserSearchRow } from "@carlnotes/contracts/search"
import { toNormalizedUsername } from "@carlnotes/contracts/usernames"
import { type DbHandle, db } from "@carlnotes/db"
import { toOpenAccountFilter } from "@carlnotes/db/accountClosing"
import { toNotUserBlockedAuthorFilter } from "@carlnotes/db/contentFilters"
import { loadProfileReadAccess } from "@carlnotes/db/profileReadAccess"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { zValidator } from "@hono/zod-validator"
import { and, countDistinct, eq, isNotNull, like, ne, type SQL, sql } from "drizzle-orm"
import { Hono } from "hono"
import { loadTopics } from "./activityTopics"
import { loadUserAvatarRow, withAvatarVersion } from "./avatars"
import { type AppEnv, currentProfileAudienceUser, currentUser } from "./currentUser"
import { parseJsonCursor, timedRowCursor } from "./cursors"
import {
	loadProfileCards,
	loadProfileTopicPostCards,
	loadProfileTopicTableRowPage,
	toProfileCardTopicFilter,
	toProfileTableTopicFilter,
} from "./profileCards"
import { loadAllTeamSummaries, loadProfileTeamStatuses, loadTeamSummaries } from "./team/helpers"
import { completePublicTeams, countProfileTeams, loadProfileTeamsPage, loadPublicTeams } from "./team/profileTeams"
import { toTopicTableRows } from "./topic/topicTableRows"
import { hasUserBlock } from "./userBlocks"

// the trimmed query and the most rows to read
type SearchUsersOptions = { query: string; limit: number; userId: string | null }

/**
 * Returns the users whose username contains the query, matched on the normalized username and query, shorter names
 * first.
 */
export async function searchUsers({ query, limit, userId }: SearchUsersOptions): Promise<UserSearchRow[]> {
	// normalized usernames are lowercase alphanumerics, so anything else in a query could only act as a LIKE wildcard
	const normalizedUsername = toNormalizedUsername(query).replaceAll(/[^a-z0-9]/g, "")
	// too short a username matches most of the table
	if (normalizedUsername.length < SEARCH_MIN_CHARS) {
		return []
	}

	// read the matching users and shape each as a search row with its avatar version
	const userRows = await toUserSearchQuery({ normalizedUsername, limit, userId })
	return userRows.map((userRow) => {
		const user = withAvatarVersion(userRow)
		return {
			kind: "user",
			id: user.userId,
			name: user.username,
			path: `/profiles/${user.userId}`,
			date: null,
			count: null,
			user,
		}
	})
}

/**
 * Returns the username search's query, shorter names first.
 */
// biome-ignore lint/nursery/useExplicitReturnType: drizzle's select builder type is generated, and naming it here would break on an upgrade
export function toUserSearchQuery({
	normalizedUsername,
	limit,
	userId,
}: {
	normalizedUsername: string
	limit: number
	userId: string | null
}) {
	// a signed-in user's results leave out the people they blocked, and everyone's leave out a closing account
	const userBlockFilter = userId ? toNotUserBlockedAuthorFilter(userId, users.id) : undefined
	return db
		.select({
			userId: users.id,
			username: users.username,
			avatarSource: users.avatarSource,
			avatarKey: users.avatarKey,
		})
		.from(users)
		.where(and(like(users.usernameNormalized, `%${normalizedUsername}%`), userBlockFilter, toOpenAccountFilter()))
		.orderBy(sql`length(${users.usernameNormalized})`, users.id)
		.limit(limit)
}

// whether the person's own profile also returns their table rows with the owner's columns, and the zero-based page of
// the Topic Posts
type LoadProfileOptions = {
	isTeamPageRequested?: boolean
	includesOwnTopics?: boolean
	topicPostsPage?: number
}

/**
 * A user's public profile by id, with one page of each list it pages, or null if there is no such user.
 * An owner viewing their own profile sees their private and invite topics, which are hidden for everyone else except an admin.
 * With includesOwnTopics, the person's own profile also returns their table rows with the owner's columns.
 */
export async function loadProfile(
	profileUserId: string,
	userId: string | null,
	{ includesOwnTopics = false, topicPostsPage = 0, isTeamPageRequested = false }: LoadProfileOptions = {},
): Promise<ProfileResponse | null> {
	// the person, who reads the profile, and whether the signed-in reader has blocked the person
	const isOwnProfile = userId === profileUserId
	const [user, profileReadAccess, isUserBlocked] = await Promise.all([
		loadUserAvatarRow(profileUserId),
		loadProfileReadAccess(profileUserId, userId),
		userId !== null && !isOwnProfile && hasUserBlock(userId, profileUserId),
	])
	if (!user) {
		return null
	}

	// the page's independent reads together: one page of the topic cards with every film and podcast episode of their
	// topics, one page of the person's published Topic Posts, the subscriber count, one page of the topic table, and the
	// teams
	const cardTopicFilter = toProfileCardTopicFilter({ profileUserId: user.id, profileReadAccess })
	const [profileCards, profileTopicPostCards, subscriberCount, profileTopicsPage, profileTeams] = await Promise.all([
		loadProfileCards({
			topicFilter: cardTopicFilter,
			profileUserId: user.id,
			userId,
			topicCardsPage: 0,
		}),
		// anyone but the person reads the posts of public topics alone
		loadProfileTopicPostCards(user.id, isOwnProfile, topicPostsPage),
		countDistinctSubscribers(user.id),
		loadProfileTopicsPage({
			profileUserId: user.id,
			userId,
			cardTopicFilter,
			page: 0,
			isOwnTopicsRead: includesOwnTopics,
		}),
		// a user's own profile shows every team they belong to.
		// other users only see the public teams they are a member of.
		isOwnProfile
			? isTeamPageRequested
				? loadTeamSummaries(user.id)
				: loadAllTeamSummaries(user.id)
			: loadPublicTeams(user.id).then((page) => (isTeamPageRequested ? page : completePublicTeams(user.id, page))),
	])
	return {
		userId: user.id,
		username: user.username,
		avatarSource: user.avatarSource,
		avatarVersion: toAvatarVersion(user),
		joinedAt: user.createdAt.toISOString(),
		subscriberCount,
		viewerCount: user.profileViewerCount,
		includesNonPublicTopics: profileReadAccess !== "public",
		isBlocked: isUserBlocked,
		topics: profileTopicsPage.topics,
		topicsPage: { page: profileTopicsPage.page, totalCount: profileTopicsPage.totalCount },
		ownTopics: profileTopicsPage.ownTopics,
		...profileTeams,
		...(profileTeams.nextCursor ? { teamCount: await countProfileTeams(user.id, isOwnProfile) } : {}),
		...profileCards,
		...profileTopicPostCards,
	}
}

// whose profile it is, the reader, the filter of the profile's card topics, the zero-based page of the table, and
// whether the person's own read adds the owner's columns
type LoadProfileTopicsPageOptions = {
	profileUserId: string
	userId: string | null
	cardTopicFilter: SQL | undefined
	page: number
	isOwnTopicsRead: boolean
}

/**
 * Loads one zero-based page of a profile's topic table, oldest first, with where the page sits. On the person's own
 * profile the table lists every topic they own or a team of theirs holds, with the owner's columns if the read asks
 * for them, and for anyone else it lists the cards' topics.
 */
export async function loadProfileTopicsPage({
	profileUserId,
	userId,
	cardTopicFilter,
	page,
	isOwnTopicsRead,
}: LoadProfileTopicsPageOptions): Promise<ProfileTopicsPage & CardsPagePosition> {
	// the page of the table's topics
	const isOwnProfile = userId === profileUserId
	const { rows: topicRows, position: topicsPagePosition } = await loadProfileTopicTableRowPage(
		isOwnProfile ? toProfileTableTopicFilter(profileUserId) : cardTopicFilter,
		page,
	)

	// the page's rows, and the person's own rows with the owner's columns
	const topicIds = topicRows.map((topicRow) => topicRow.id)
	const [topicTableRows, ownTopics] = await Promise.all([
		// the same row builder the team page uses
		toTopicTableRows(topicRows, userId),
		isOwnTopicsRead && isOwnProfile && userId ? loadOwnProfileTopics(topicIds, userId) : null,
	])
	return { topics: topicTableRows, ownTopics, ...topicsPagePosition }
}

// the person's own table rows in the table's order, oldest first. the topics they don't own show no month's cost or
// scans, which only the owner sees
async function loadOwnProfileTopics(topicIds: string[], userId: string): Promise<OwnerTopic[]> {
	// load the rows, then put them back in the table's order
	const ownerTopics = await loadTopics({ topicIds, signedInUserId: userId, mentionUserId: userId })
	const ownerTopicById = new Map(ownerTopics.map((ownerTopic) => [ownerTopic.id, ownerTopic]))
	return topicIds.flatMap((topicId) => {
		const ownerTopic = ownerTopicById.get(topicId)
		if (!ownerTopic) {
			return []
		}
		// clear the cost and scans of a topic the person does not own
		return ownerTopic.ownerUserId === userId ? [ownerTopic] : [{ ...ownerTopic, monthCostCents: 0, scans: [] }]
	})
}

/**
 * How many distinct people subscribe to this user's public topics.
 */
export async function countDistinctSubscribers(userId: string, handle: DbHandle = db): Promise<number> {
	// every subscriber id across the owner's public topics
	const subscriberIds = handle
		.select({ subscriberId: subscriptions.subscriberUserId })
		.from(subscriptions)
		.innerJoin(topics, eq(topics.id, subscriptions.topicId))
		.where(and(eq(topics.ownerId, userId), eq(topics.visibility, "public"), eq(subscriptions.isActive, true)))
		.as("subscriber_ids")

	// count each person once, and never the owner following their own topic
	const [subscribers] = await handle
		.select({ subscriberCount: countDistinct(subscriberIds.subscriberId) })
		.from(subscriberIds)
		.where(and(isNotNull(subscriberIds.subscriberId), ne(subscriberIds.subscriberId, userId)))
	return subscribers?.subscriberCount ?? 0
}

// the public profile routes: the profile page, its page read, and the profile's team statuses
export const profilesRoute = new Hono<AppEnv>()
	// a profile does not require a session. but a session is required to show non-public topics to the owner or an
	// admin, and the visitor audience reads the profile with none
	.get("/profiles/:userId", zValidator("query", profileWithTeamsQuery), async (context) => {
		const userId = currentProfileAudienceUser(context, context.req.valid("query").audience)
		const profile = await loadProfile(context.req.param("userId"), userId, {
			includesOwnTopics: true,
			isTeamPageRequested: Boolean(context.req.valid("query").pagedTeams),
		})
		return profile ? context.json(profile) : context.json({ error: "not found" }, 404)
	})
	.get("/profiles/:userId/teams", zValidator("query", profileTeamsQuery), async (context) => {
		// Recheck the profile and the active audience for each continuation.
		const { cursor, audience } = context.req.valid("query")
		const profileId = context.req.param("userId")
		if (!(await loadUserAvatarRow(profileId))) {
			return context.json({ error: "not found" }, 404)
		}
		const page = await loadProfileTeamsPage(
			profileId,
			currentProfileAudienceUser(context, audience) === profileId,
			cursor,
		)
		return page ? context.json(page) : context.json({ error: "invalid cursor" }, 400)
	})
	.get("/profiles/:userId/team-statuses", zValidator("query", profileTeamStatusesQuery), async (context) => {
		// the user's teams, each with the profile user's status there
		const userId = currentUser(context)
		if (!userId) {
			return context.json({ error: "unauthorized" }, 401)
		}
		// A blank cursor opts in to the first page. Earlier mobile clients omit the parameter.
		const { cursor } = context.req.valid("query")
		const boundary = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
		if (cursor && !boundary) {
			return context.json({ error: "invalid cursor" }, 400)
		}
		// Read one page for current clients.
		const profileId = context.req.param("userId")
		const firstStatusPage = await loadProfileTeamStatuses(userId, profileId, boundary)
		if (cursor !== undefined) {
			return context.json(firstStatusPage)
		}

		// Assemble the released response from the same bounded reads.
		let nextStatusCursor = firstStatusPage.nextCursor
		while (nextStatusCursor) {
			const statusBoundary = parseJsonCursor(timedRowCursor, nextStatusCursor)
			if (!statusBoundary) {
				throw new Error("Invalid team status cursor")
			}
			// Preserve the order and omit cursors on the legacy response.
			const nextStatusPage = await loadProfileTeamStatuses(userId, profileId, statusBoundary)
			firstStatusPage.teams.push(...nextStatusPage.teams)
			nextStatusCursor = nextStatusPage.nextCursor
		}
		return context.json({ teams: firstStatusPage.teams })
	})
