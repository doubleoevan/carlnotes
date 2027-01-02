// one group of a person's news as rows: the group's Podcast Episodes, Topic Posts, Comments, reactions, Findings, and
// Schedule Changes inside a window, read together newest first with the group's row count

import { db, isFindingShown } from "@carlnotes/db"
import {
	isNotExplainerTopicPost,
	toActivatedAfterFilter,
	toActivatedScanFilter,
	toNotAdminBlockedAuthorFilter,
	toPlatformAdminFilter,
} from "@carlnotes/db/contentFilters"
import { type ProfileReadAccess, toAdminReadFilter } from "@carlnotes/db/profileReadAccess"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { scheduleChanges } from "@carlnotes/db/schema/scanCalendar"
import { findings, resources, scans } from "@carlnotes/db/schema/scans"
import { comments, reactions } from "@carlnotes/db/schema/social"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { userBlocks } from "@carlnotes/db/schema/userBlocks"
import { users } from "@carlnotes/db/schema/users"
import { scanTopicFilter } from "@carlnotes/db/topicKindFilters"
import { toOwningTeamEditFilter, toTopicAccessFilter } from "@carlnotes/db/topicPermissions"
import type { TopicIdsByUpdatesGroup, TopicUpdatesGroup } from "@carlnotes/db/topicUpdatesGroups"
import {
	and,
	asc,
	type Column,
	count,
	desc,
	eq,
	inArray,
	isNotNull,
	isNull,
	max,
	notInArray,
	or,
	type SQL,
	sql,
} from "drizzle-orm"
import { alias, unionAll } from "drizzle-orm/pg-core"
import {
	SOCIAL_TARGET_JOIN_COLUMNS,
	toOpenSocialTargetFilter,
	withSocialTargetJoins,
} from "../social/socialTargetJoins"
import {
	toCommentCandidateIdReads,
	toCommentReactionCandidateIdReads,
	toOwnCandidateFilter,
	toReactionCandidateIdReads,
	toTopicPostCandidateIdReads,
	toWindowFilter,
} from "./newsCandidateIds"
import { toNewsEventColumns } from "./newsEventColumns"

// who wrote, posted, or reacted, the Comment a reply answers or a reaction is on, and that Comment's author
const actors = alias(users, "actors")
const targetComments = alias(comments, "target_comments")
const commentAuthors = alias(users, "comment_authors")

// one group's read: its place in the news, every group's Topic ids, whose news it is, who reads it and how, the window,
// and the page
export type LoadNewsEventRowsOptions = {
	group: TopicUpdatesGroup
	topicIds: TopicIdsByUpdatesGroup
	profileUserId: string | null
	readerUserId: string | null
	// an admin reads somebody else's news as that person. null for a Team's news
	profileReadAccess: ProfileReadAccess | null
	// the window's two ends, and the page inside the group
	since: Date
	until: Date
	limit: number
	offset: number
	// whether the read counts the group's rows in the window. a read that takes the totals from a cursor does not
	isWindowCounted: boolean
}

// a row of the news as the read returns it, with every row of its group in the window counted, or 0 if the read does
// not count them
export type NewsEventRow = Awaited<ReturnType<typeof loadNewsEventRows>>[number]

/**
 * Loads one page of one group's news rows, newest first, with rows of one time in the order of their kinds. A group
 * past the first leaves out what the own group holds: the person's Topic Posts, the replies and reactions to their
 * Comments, and the Comments and reactions on their Topic Posts.
 */
// biome-ignore lint/nursery/useExplicitReturnType: the row's type is the union's generated type, which NewsEventRow names
export async function loadNewsEventRows(read: LoadNewsEventRowsOptions) {
	// Skip only groups excluded by access. An empty own query can still match a person's posts.
	const { group, topicIds, limit, offset } = read
	const groupQuery = topicIds[group]
	if (!groupQuery) {
		return []
	}

	// Share the same Topic subquery across all event kinds and their candidate filters.
	const groupTopics = db.$with("group_topics", { id: topics.id }).as(groupQuery.getSQL())
	const ids = db.select({ id: groupTopics.id }).from(groupTopics)
	const options = { ...read, topicIds: { ...topicIds, [group]: ids } }

	// the rows of every kind, read together
	const newsEvents = db
		.$with("news_events")
		.as(
			unionAll(
				toPodcastEpisodeRows(options),
				toTopicPostRows(options),
				toCommentRows(options),
				toReactionRows(options),
				toCommentReactionRows(options),
				toFindingRows(options),
				toScheduleChangeRows(options),
			),
		)
	return db
		.with(groupTopics, newsEvents)
		.select({
			// the row's kind, record, time, and Topic
			kind: newsEvents.kind,
			id: newsEvents.id,
			occurredAt: newsEvents.occurredAt,
			topicId: newsEvents.topicId,
			topicName: newsEvents.topicName,
			topicKind: newsEvents.topicKind,
			topicInspectionKind: newsEvents.topicInspectionKind,
			topicPackageSkill: newsEvents.topicPackageSkill,
			// who did it, the row's title and text, and a reaction's type or count
			actorUserId: newsEvents.actorUserId,
			actorUsername: newsEvents.actorUsername,
			title: newsEvents.title,
			body: newsEvents.body,
			reactionType: newsEvents.reactionType,
			reactionCount: newsEvents.reactionCount,
			// what the row's link opens
			findingId: newsEvents.findingId,
			season: newsEvents.season,
			episodeNumber: newsEvents.episodeNumber,
			topicPostId: newsEvents.topicPostId,
			commentId: newsEvents.commentId,
			commentAuthorUserId: newsEvents.commentAuthorUserId,
			commentAuthorUsername: newsEvents.commentAuthorUsername,
			// the image the row shows: its Podcast Episode's or its published Topic Post's own, or its Topic's
			topicImageHash: newsEvents.topicImageHash,
			topicPostImageHash: newsEvents.topicPostImageHash,
			podcastEpisodeId: newsEvents.podcastEpisodeId,
			podcastEpisodeImageHash: newsEvents.podcastEpisodeImageHash,
			listenerCount: newsEvents.listenerCount,
			// every row of the group in the window, if the read counts them
			total: (options.isWindowCounted ? sql<number>`count(*) over ()` : sql<number>`0`).mapWith(Number),
		})
		.from(newsEvents)
		.orderBy(desc(newsEvents.occurredAt), asc(newsEvents.kindRank), asc(newsEvents.id))
		.limit(limit)
		.offset(offset)
}

// Compute the reader's two block lists through their indexes once per event type.
function toNewsAuthorFilter(readerId: string | null, authorId: Column): SQL | undefined {
	const visible = toNotAdminBlockedAuthorFilter(authorId)
	if (!readerId) {
		return visible
	}

	// Preserve anonymous events and hide either direction of a block.
	const blocked = db
		.select({ id: userBlocks.blockedUserId })
		.from(userBlocks)
		.where(eq(userBlocks.blockerUserId, readerId))
	// Include people who blocked the reader.
	const blockers = db
		.select({ id: userBlocks.blockerUserId })
		.from(userBlocks)
		.where(eq(userBlocks.blockedUserId, readerId))
	return and(visible, or(isNull(authorId), notInArray(authorId, blocked.unionAll(blockers))))
}

// whether a column's Topic is one of the group's
function toGroupTopicFilter(topicIdColumn: Column, { group, topicIds }: LoadNewsEventRowsOptions): SQL {
	const query = topicIds[group]
	return query ? inArray(topicIdColumn, query) : sql`false`
}

// a Comment's or a reaction's place in the group. the own group also holds what hangs on the person's Comments and
// Topic Posts, on any Topic the reader may open, and a later group leaves those rows out
function toGroupScopeFilter(
	topicIdColumn: Column,
	isOnPersonTarget: SQL | undefined,
	options: LoadNewsEventRowsOptions,
): SQL | undefined {
	const groupTopicFilter = toGroupTopicFilter(topicIdColumn, options)
	if (!options.profileUserId) {
		return groupTopicFilter
	}
	if (options.group !== "own") {
		return and(groupTopicFilter, sql`(${isOnPersonTarget}) is not true`)
	}

	// the person opens what their account may open, and as an admin every Topic but an inspection. anyone else opens a
	// public Topic
	const { readerUserId, profileUserId, profileReadAccess } = options
	const isPublicTopic = eq(topics.visibility, "public")
	const isOpenTopic =
		readerUserId === profileUserId
			? or(toTopicAccessFilter(readerUserId), isPublicTopic, and(scanTopicFilter, toPlatformAdminFilter(readerUserId)))
			: isPublicTopic

	// leave out the inspections that aren't public from an admin's read of another person's news
	const adminReadFilter = profileReadAccess ? toAdminReadFilter(profileReadAccess) : undefined
	return or(groupTopicFilter, and(isOnPersonTarget, isOpenTopic, adminReadFilter))
}

// the group's Podcast Episodes published in the window that the reader may listen to
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toPodcastEpisodeRows(options: LoadNewsEventRowsOptions) {
	return db
		.select(
			toNewsEventColumns({
				kind: "podcastEpisode",
				id: podcastEpisodes.id,
				occurredAt: podcastEpisodes.publishedAt,
				title: podcastEpisodes.title,
				season: podcastEpisodes.season,
				episodeNumber: podcastEpisodes.episodeNumber,
				podcastEpisodeId: podcastEpisodes.id,
				podcastEpisodeImageHash: podcastEpisodes.imageHash,
				listenerCount: podcastEpisodes.listenerCount,
			}),
		)
		.from(podcastEpisodes)
		.innerJoin(topics, eq(topics.id, podcastEpisodes.topicId))
		.where(
			and(
				toGroupTopicFilter(podcastEpisodes.topicId, options),
				eq(podcastEpisodes.status, "published"),
				toWindowFilter(podcastEpisodes.publishedAt, options),
				toActivatedAfterFilter(options.readerUserId, podcastEpisodes.publishedAt),
			),
		)
}

// the group's Topic Posts published in the window, by authors the reader sees. the own group also holds the person's
// own posts on any Topic the reader may open, and a later group leaves those out
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toTopicPostRows(options: LoadNewsEventRowsOptions) {
	const isPersonPost = eq(topicPosts.authorUserId, sql`${options.profileUserId}`)
	return db
		.select(
			toNewsEventColumns({
				kind: "topicPost",
				id: topicPosts.id,
				occurredAt: topicPosts.publishedAt,
				actorUserId: actors.id,
				actorUsername: actors.username,
				title: topicPosts.title,
				topicPostId: topicPosts.id,
				topicPostImageHash: topicPosts.imageHash,
			}),
		)
		.from(topicPosts)
		.innerJoin(topics, eq(topics.id, topicPosts.topicId))
		.innerJoin(actors, eq(actors.id, topicPosts.authorUserId))
		.where(
			and(
				toGroupScopeFilter(topicPosts.topicId, isPersonPost, options),
				toOwnCandidateFilter(topicPosts.id, options, toTopicPostCandidateIdReads),
				toWindowFilter(topicPosts.publishedAt, options),
				toActivatedAfterFilter(options.readerUserId, topicPosts.publishedAt),
				toNewsAuthorFilter(options.readerUserId, topicPosts.authorUserId),
				isNotExplainerTopicPost,
			),
		)
}

// the group's Comments and replies posted in the window, by authors the reader sees, on what the reader may open
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toCommentRows(options: LoadNewsEventRowsOptions) {
	// a reply to the person's Comment and a Comment on their Topic Post belong to the own group
	const isOnPersonTarget = or(
		eq(targetComments.authorUserId, sql`${options.profileUserId}`),
		eq(topicPosts.authorUserId, sql`${options.profileUserId}`),
	)
	return withSocialTargetJoins(
		db
			.select(
				toNewsEventColumns({
					kind: "comment",
					id: comments.id,
					occurredAt: comments.createdAt,
					actorUserId: actors.id,
					actorUsername: actors.username,
					body: comments.body,
					commentId: comments.id,
					...SOCIAL_TARGET_JOIN_COLUMNS,
				}),
			)
			.from(comments)
			.leftJoin(actors, eq(actors.id, comments.authorUserId))
			.leftJoin(targetComments, eq(targetComments.id, comments.parentCommentId))
			.$dynamic(),
		comments,
	).where(
		and(
			toWindowFilter(comments.createdAt, options),
			toGroupScopeFilter(comments.targetTopicId, isOnPersonTarget, options),
			toOwnCandidateFilter(comments.id, options, toCommentCandidateIdReads),
			toNewsAuthorFilter(options.readerUserId, comments.authorUserId),
			toOpenSocialTargetFilter(options.readerUserId),
		),
	)
}

// the group's reactions saved in the window on a Topic, a Finding, a Podcast Episode, or a Topic Post, one row each
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toReactionRows(options: LoadNewsEventRowsOptions) {
	// a reaction on the person's Topic Post belongs to the own group
	const isOnPersonTarget = eq(topicPosts.authorUserId, sql`${options.profileUserId}`)
	return withSocialTargetJoins(
		db
			.select(
				toNewsEventColumns({
					kind: "reaction",
					id: reactions.id,
					occurredAt: reactions.createdAt,
					actorUserId: actors.id,
					actorUsername: actors.username,
					reactionType: reactions.reactionType,
					...SOCIAL_TARGET_JOIN_COLUMNS,
				}),
			)
			.from(reactions)
			.innerJoin(actors, eq(actors.id, reactions.userId))
			.$dynamic(),
		reactions,
	).where(
		and(
			isNull(reactions.commentId),
			toWindowFilter(reactions.createdAt, options),
			toGroupScopeFilter(reactions.targetTopicId, isOnPersonTarget, options),
			toOwnCandidateFilter(reactions.id, options, toReactionCandidateIdReads),
			toNewsAuthorFilter(options.readerUserId, reactions.userId),
			toOpenSocialTargetFilter(options.readerUserId),
		),
	)
}

// the group's reactions saved in the window on Comments, one row per Comment with their count and the newest time.
// the count leaves out a reaction by a person the reader does not see
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toCommentReactionRows(options: LoadNewsEventRowsOptions) {
	// each Comment's reactions in the window. the own group reads its candidates, and a later group's read is a range
	// read of its Topics
	const commentReactionCounts = db
		.select({
			commentId: reactions.commentId,
			reactionCount: count().as("comment_reaction_count"),
			newestReactedAt: max(reactions.createdAt).as("newest_reacted_at"),
		})
		.from(reactions)
		.where(
			and(
				isNotNull(reactions.commentId),
				toWindowFilter(reactions.createdAt, options),
				options.group === "own"
					? toOwnCandidateFilter(reactions.id, options, toCommentReactionCandidateIdReads)
					: toGroupTopicFilter(reactions.targetTopicId, options),
				toNewsAuthorFilter(options.readerUserId, reactions.userId),
			),
		)
		.groupBy(reactions.commentId)
		.as("comment_reaction_counts")

	// reactions on the person's Comment belong to the own group
	const isOnPersonTarget = eq(targetComments.authorUserId, sql`${options.profileUserId}`)
	return withSocialTargetJoins(
		db
			.select(
				toNewsEventColumns({
					kind: "reaction",
					id: targetComments.id,
					occurredAt: commentReactionCounts.newestReactedAt,
					reactionCount: commentReactionCounts.reactionCount,
					commentId: targetComments.id,
					commentAuthorUserId: commentAuthors.id,
					commentAuthorUsername: commentAuthors.username,
					...SOCIAL_TARGET_JOIN_COLUMNS,
				}),
			)
			.from(commentReactionCounts)
			.innerJoin(targetComments, eq(targetComments.id, commentReactionCounts.commentId))
			.leftJoin(commentAuthors, eq(commentAuthors.id, targetComments.authorUserId))
			.$dynamic(),
		targetComments,
	).where(
		and(
			toGroupScopeFilter(targetComments.targetTopicId, isOnPersonTarget, options),
			toNewsAuthorFilter(options.readerUserId, targetComments.authorUserId),
			toOpenSocialTargetFilter(options.readerUserId),
		),
	)
}

// the group's Findings kept in the window that the Topic's Feed shows the reader
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toFindingRows(options: LoadNewsEventRowsOptions) {
	return db
		.select(
			toNewsEventColumns({
				kind: "finding",
				id: findings.id,
				occurredAt: findings.createdAt,
				title: sql`coalesce(${resources.title}, ${resources.url})`,
				findingId: findings.id,
			}),
		)
		.from(findings)
		.innerJoin(resources, eq(resources.id, findings.resourceId))
		.innerJoin(scans, eq(scans.id, findings.scanId))
		.innerJoin(topics, eq(topics.id, findings.topicId))
		.where(
			and(
				toGroupTopicFilter(findings.topicId, options),
				toWindowFilter(findings.createdAt, options),
				isFindingShown,
				toActivatedScanFilter(options.readerUserId),
			),
		)
}

// the group's Schedule Changes saved in the window, for a user who may edit their Topic, on their home, their own
// profile, or a Team's news. a follower and a user on another person's profile get none, and an undone change is
// deleted
// biome-ignore lint/nursery/useExplicitReturnType: the union needs the query's generated type
function toScheduleChangeRows(options: LoadNewsEventRowsOptions) {
	const { readerUserId, profileUserId } = options
	const isOwnNewsRead = readerUserId !== null && (profileUserId === null || profileUserId === readerUserId)
	return db
		.select(
			toNewsEventColumns({
				kind: "scheduleChange",
				id: scheduleChanges.id,
				occurredAt: scheduleChanges.createdAt,
				actorUserId: actors.id,
				actorUsername: actors.username,
			}),
		)
		.from(scheduleChanges)
		.innerJoin(topics, eq(topics.id, scheduleChanges.topicId))
		.leftJoin(actors, eq(actors.id, scheduleChanges.userId))
		.where(
			and(
				toGroupTopicFilter(scheduleChanges.topicId, options),
				toWindowFilter(scheduleChanges.createdAt, options),
				isOwnNewsRead ? toOwningTeamEditFilter(readerUserId) : sql`false`,
				toNewsAuthorFilter(readerUserId, scheduleChanges.userId),
			),
		)
}
