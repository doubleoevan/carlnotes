// the read filters that decide what one user sees: rows by a person they blocked, subjects they reported, the topics
// they hold a role on, and the topic chat rooms a team still has
import { personalSourceKinds } from "@carlnotes/contracts/enums"
import type { ReportSubjectKind } from "@carlnotes/contracts/reports"
import {
	and,
	eq,
	exists,
	inArray,
	isNotNull,
	isNull,
	ne,
	notExists,
	notInArray,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm"
import { type DbHandle, db } from "./index"
import { toClosedRepositoryFilter } from "./inspectionMetadata"
import { githubRepositoryGrants, inspectionRepositories } from "./schema/inspectionRepositories"
import { reports } from "./schema/reports"
import { scans } from "./schema/scans"
import { teamMembers } from "./schema/teams"
import { teamTopics } from "./schema/teamTopics"
import { topicPosts } from "./schema/topicPosts"
import { sources, subscriptions, topics } from "./schema/topics"
import { userBlocks } from "./schema/userBlocks"
import { users } from "./schema/users"

/** Keep private code out of search and Specials even when the reader has direct access. */
export function toDiscoverableRepositoryFilter(): SQL {
	const repo = inspectionRepositories
	const grant = githubRepositoryGrants
	return notExists(
		db
			.select({ id: repo.topicId })
			.from(repo)
			.leftJoin(
				grant,
				and(
					eq(grant.id, repo.githubGrantId),
					eq(grant.ownerId, repo.ownerId),
					eq(grant.githubRepositoryId, repo.githubRepositoryId),
				),
			)
			.where(
				and(eq(repo.topicId, topics.id), or(sql`${repo.repositoryVisibility} <> 'public'`, toClosedRepositoryFilter())),
			),
	)
}

// the reports that hide their subject from the reporter: the open ones and the cleared ones they did not remove
export const OPEN_OR_CLEARED_REPORT_FILTER = and(
	isNull(reports.withdrawnAt),
	or(isNull(reports.resolvedAt), eq(reports.resolution, "cleared")),
) as SQL

// a Topic Post other than the explainer Topic Post. many Topics have the same one, so only the page of its own Topic
// lists it. the query joins the Topic
export const isNotExplainerTopicPost = sql`${topicPosts.id} is distinct from ${topics.explainerTopicPostId}`

// the ready Sources every user and visitor of a topic may see. a personal Source belongs to its sender
export const isReadySharedSource = and(eq(sources.status, "ready"), notInArray(sources.kind, [...personalSourceKinds]))

// the filter that passes a row with no author, or one whose author the query finds nothing for
function toAuthorFilter(authorUserIdColumn: SQLWrapper, authorQuery: SQLWrapper): SQL {
	return or(isNull(authorUserIdColumn), notExists(authorQuery)) as SQL
}

/**
 * Returns the filter that keeps rows by a person the user has blocked out of a read. A row with no author passes.
 * The user is an id, or a column for a read of many users at once.
 */
export function toNotUserBlockedAuthorFilter(userId: string | SQLWrapper, authorUserIdColumn: SQLWrapper): SQL {
	return toAuthorFilter(
		authorUserIdColumn,
		db
			.select({ blockedUserId: userBlocks.blockedUserId })
			.from(userBlocks)
			.where(and(eq(userBlocks.blockerUserId, userId), eq(userBlocks.blockedUserId, authorUserIdColumn))),
	)
}

/**
 * Returns the filter that keeps rows by an author in a user block with the user, in either direction, out of a read. A
 * row with no author passes. A user block hides both people's text from each other.
 */
export function toNoUserBlockBetweenFilter(userId: string | SQLWrapper, authorUserIdColumn: SQLWrapper): SQL {
	return toAuthorFilter(
		authorUserIdColumn,
		db
			.select({ blockedUserId: userBlocks.blockedUserId })
			.from(userBlocks)
			.where(toUserBlockBetweenCondition(userId, authorUserIdColumn)),
	)
}

// a user block row between two users, whichever of them blocked the other
function toUserBlockBetweenCondition(userId: string | SQLWrapper, otherUserId: string | SQLWrapper): SQL {
	return or(
		and(eq(userBlocks.blockerUserId, userId), eq(userBlocks.blockedUserId, otherUserId)),
		and(eq(userBlocks.blockerUserId, otherUserId), eq(userBlocks.blockedUserId, userId)),
	) as SQL
}

/**
 * Returns whether a user block exists between two users, in either direction.
 */
export async function hasUserBlockBetween({
	userId,
	otherUserId,
	handle = db,
}: {
	userId: string
	otherUserId: string
	handle?: DbHandle
}): Promise<boolean> {
	const [userBlockRow] = await handle
		.select({ blockedUserId: userBlocks.blockedUserId })
		.from(userBlocks)
		.where(toUserBlockBetweenCondition(userId, otherUserId))
		.limit(1)
	return Boolean(userBlockRow)
}

/**
 * Returns the filter that keeps rows by an author under an admin block out of a read. A row with no author passes.
 */
export function toNotAdminBlockedAuthorFilter(authorUserIdColumn: SQLWrapper): SQL {
	return toAuthorFilter(
		authorUserIdColumn,
		db
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, authorUserIdColumn), isNotNull(users.adminBlockedAt))),
	)
}

/**
 * Returns the filter that keeps a row out of a read: its author is under an admin block, or, for a signed-in user, its
 * author is in a user block with the user in either direction. The user is an id, a column for a read of many users at
 * once, or null for a visitor. A row with no author passes.
 */
export function toVisibleAuthorFilter(userId: string | SQLWrapper | null, authorUserIdColumn: SQLWrapper): SQL {
	// a visitor's read hides only an admin-blocked author
	const notAdminBlockedFilter = toNotAdminBlockedAuthorFilter(authorUserIdColumn)
	if (!userId) {
		return notAdminBlockedFilter
	}
	return and(notAdminBlockedFilter, toNoUserBlockBetweenFilter(userId, authorUserIdColumn)) as SQL
}

/**
 * Returns the filter that keeps a user's reported subjects out of a read, by the column that holds the subject id.
 * The user is an id, or a column for a read of many users at once.
 */
export function toUnreportedFilter(
	userId: string | SQLWrapper,
	subjectKind: ReportSubjectKind,
	subjectIdColumn: SQLWrapper,
): SQL {
	// a message id is a bigint, so the stored text id is compared against the column as text
	return notExists(
		db
			.select({ id: reports.id })
			.from(reports)
			.where(
				and(
					eq(reports.reporterUserId, userId),
					eq(reports.subjectKind, subjectKind),
					eq(reports.subjectId, sql`${subjectIdColumn}::text`),
					OPEN_OR_CLEARED_REPORT_FILTER,
				),
			),
	)
}

/**
 * Returns whether the user has a role on a topic in SQL: they own it, a team of theirs owns it, or a team of theirs
 * holds it through a share. The user is an id, or a column for a read of many users at once.
 */
export function toTopicRoleFilter(userId: string | SQLWrapper): SQL | undefined {
	// the user's active teams, and the topics shared with those teams
	const memberTeamIds = db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
	const sharedTopicIds = db
		.select({ topicId: teamTopics.topicId })
		.from(teamTopics)
		.where(inArray(teamTopics.teamId, memberTeamIds))

	// a topic the user owns, or one their teams own or hold
	return or(eq(topics.ownerId, userId), inArray(topics.teamId, memberTeamIds), inArray(topics.id, sharedTopicIds))
}

/**
 * Returns the filter that keeps an invite topic's scans from before the user's subscription activated out of a read
 * that joins topics and scans. An admin and a role on the topic read every scan, and a null user reads none of them.
 */
export function toActivatedScanFilter(userId: string | null): SQL {
	return toActivatedAfterFilter(userId, scans.startedAt)
}

/**
 * Returns the filter that keeps what an invite topic held before the user's subscription activated out of a read that
 * joins topics, by the column that holds each row's time. An admin and a role on the topic read every row, and a null
 * user reads none of them.
 */
export function toActivatedAfterFilter(userId: string | null, timeColumn: SQLWrapper): SQL {
	const isNotInviteTopic = ne(topics.visibility, "invite")
	if (!userId) {
		return isNotInviteTopic
	}

	// the earliest activation of the user's active subscription wins
	const activatedAtQuery = db
		.select({ activatedAt: sql`min(${subscriptions.createdAt})` })
		.from(subscriptions)
		.where(
			and(
				eq(subscriptions.topicId, topics.id),
				eq(subscriptions.subscriberUserId, userId),
				eq(subscriptions.isActive, true),
			),
		)
	return or(
		isNotInviteTopic,
		toPlatformAdminFilter(userId),
		toTopicRoleFilter(userId),
		sql`${timeColumn} > (${activatedAtQuery})`,
	) as SQL
}

/** Checks the user's platform role in the same statement as the protected read. */
export function toPlatformAdminFilter(userId: string): SQL {
	return exists(
		db
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, userId), eq(users.role, "admin"))),
	)
}

/**
 * The filter for whether a team owns a topic or holds a share of it. The team and the topic are ids, or columns for a
 * read of many chat rooms at once.
 */
export function toTeamHoldsTopicFilter(teamId: string | SQLWrapper, topicId: string | SQLWrapper): SQL | undefined {
	// the team owns the topic
	const ownedTopicQuery = db
		.select({ topicId: topics.id })
		.from(topics)
		.where(and(eq(topics.id, topicId), eq(topics.teamId, teamId)))

	// the topic was shared with the team
	const sharedTopicQuery = db
		.select({ topicId: teamTopics.topicId })
		.from(teamTopics)
		.where(and(eq(teamTopics.topicId, topicId), eq(teamTopics.teamId, teamId)))
	return or(exists(ownedTopicQuery), exists(sharedTopicQuery))
}
