// the activity a notifications email reads: who reacted to, commented on, replied to, or mentioned each recipient
import type { REACTION_TYPE_LABELS } from "@carlnotes/contracts/social"
import { toCommentFirstLine } from "@carlnotes/contracts/socialText"
import { db, isFindingShown } from "@carlnotes/db"
import { toNoUserBlockBetweenFilter } from "@carlnotes/db/contentFilters"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import { findings, resources } from "@carlnotes/db/schema/scans"
import { commentMentions, comments, reactions } from "@carlnotes/db/schema/social"
import { topicPosts } from "@carlnotes/db/schema/topicPosts"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { type NamedTopic, namedTopicColumns } from "@carlnotes/db/topicPermissions"
import type { NotificationsEmailItem } from "@carlnotes/emails/notifications-email"
import { and, type Column, eq, gt, isNull, lte, ne, or, type SQL, sql } from "drizzle-orm"
import { alias, type PgSelect } from "drizzle-orm/pg-core"

// the author of a reaction or a comment, joined from the users table, and the comment a reaction or a reply is on
const authors = alias(users, "authors")
const targetComments = alias(comments, "target_comments")

// one thing that happened to a recipient: who did it and when, their words, and the Topic it was on
export type NotificationsEmailRow = {
	recipientUserId: string
	kind: NotificationsEmailItem["kind"]
	authorUsername: string
	reactionType: keyof typeof REACTION_TYPE_LABELS | null
	text: string | null
	createdAt: Date
	// the Topic, and the Finding, the Podcast Episode, or the Topic Post on it that the activity names, if it names one
	topic: NamedTopic
	findingId: string | null
	findingTitle: string | null
	topicPost: { id: string; title: string } | null
	// the publish time gates the Podcast Episode behind a subscription's activation
	podcastEpisode: {
		id: string
		title: string | null
		season: number | null
		episodeNumber: number | null
		publishedAt: Date | null
	} | null
	// how many of the recipient's items the row counts: every one of its read on what the row is on for the newest of
	// them, and none for the others
	itemCount: number
}

// the columns every activity read selects of the Topic and of the Finding, Podcast Episode, or Topic Post on it
const emailTargetColumns = {
	topic: namedTopicColumns,
	findingId: findings.id,
	findingTitle: sql<string | null>`coalesce(${resources.title}, ${resources.url})`,
	podcastEpisode: {
		id: podcastEpisodes.id,
		title: podcastEpisodes.title,
		season: podcastEpisodes.season,
		episodeNumber: podcastEpisodes.episodeNumber,
		publishedAt: podcastEpisodes.publishedAt,
	},
	topicPost: { id: topicPosts.id, title: topicPosts.title },
}

// whether a recipient is someone other than the author of the Topic Post an activity is on, who already reads the
// activity as one on their post
function toNotTopicPostAuthorFilter(recipientUserId: Column): SQL {
	return sql`(${topicPosts.authorUserId} is null or ${recipientUserId} <> ${topicPosts.authorUserId})`
}

// how many characters of a comment's body a read returns
const COMMENT_BODY_CHARS = 500

// the columns of a read of reactions, and of a read of comments
const reactionEmailColumns = {
	authorUsername: authors.username,
	reactionType: reactions.reactionType,
	createdAt: reactions.createdAt,
	...emailTargetColumns,
}
const commentEmailColumns = {
	authorUsername: authors.username,
	text: sql<string>`left(${comments.body}, ${sql.raw(String(COMMENT_BODY_CHARS))})`,
	createdAt: comments.createdAt,
	...emailTargetColumns,
}

// how many of a recipient's newest rows each read returns beside the newest row of each target.
const NEWEST_ROWS_PER_READ = 50

// a recipient, and the time their email starts after
export type NotificationsEmailRecipientStart = { userId: string; startAt: Date }

// the recipients with their own starts, and the time every email ends at
export type LoadNotificationsEmailRowsOptions = { recipientStarts: NotificationsEmailRecipientStart[]; endAt: Date }

// one read of reactions or comments: the column that names the recipient, the join that reaches it if the row does not,
// the row that names the target, the author, and what the read leaves out
type ActivityRead = {
	recipientUserId: Column
	joinRecipient?: <ActivityQuery extends PgSelect>(activityQuery: ActivityQuery) => ActivityQuery
	targetRow: EmailTargetRow
	authorUserId: Column
	activityFilter: SQL | undefined
}

// the reads of reactions. a reaction to a comment goes to the comment's author, and one to a Topic Post goes to its
// author too, unless its author owns the Topic and already reads it
const REACTION_READS: ({ kind: "reaction" | "commentReaction" } & ActivityRead)[] = [
	{
		kind: "reaction",
		recipientUserId: topics.ownerId,
		targetRow: reactions,
		authorUserId: reactions.userId,
		activityFilter: ne(reactions.userId, topics.ownerId),
	},
	{
		kind: "commentReaction",
		recipientUserId: targetComments.authorUserId,
		joinRecipient: (activityQuery) =>
			activityQuery.innerJoin(
				targetComments,
				eq(targetComments.id, reactions.commentId),
			) as unknown as typeof activityQuery,
		targetRow: targetComments,
		authorUserId: reactions.userId,
		activityFilter: ne(reactions.userId, targetComments.authorUserId),
	},
	{
		kind: "reaction",
		recipientUserId: topicPosts.authorUserId,
		targetRow: reactions,
		authorUserId: reactions.userId,
		activityFilter: and(ne(reactions.userId, topicPosts.authorUserId), ne(topicPosts.authorUserId, topics.ownerId)),
	},
]

// the reads of comments. a mention of the Topic's owner, or of the Topic Post's author, is already in their comments,
// and nobody mentions themself. a reply goes to the author of the comment it answers, unless they already read it as a
// comment. a comment on a Topic Post goes to its author as a reaction does
const COMMENT_READS: ({ kind: "comment" | "reply" | "mention" } & ActivityRead)[] = [
	{
		kind: "comment",
		recipientUserId: topics.ownerId,
		targetRow: comments,
		authorUserId: comments.authorUserId,
		activityFilter: ne(authors.id, topics.ownerId),
	},
	{
		kind: "mention",
		recipientUserId: commentMentions.mentionedUserId,
		joinRecipient: (activityQuery) =>
			activityQuery.innerJoin(
				commentMentions,
				eq(commentMentions.commentId, comments.id),
			) as unknown as typeof activityQuery,
		targetRow: comments,
		authorUserId: comments.authorUserId,
		activityFilter: and(
			ne(authors.id, commentMentions.mentionedUserId),
			ne(commentMentions.mentionedUserId, topics.ownerId),
			toNotTopicPostAuthorFilter(commentMentions.mentionedUserId),
		),
	},
	{
		kind: "reply",
		recipientUserId: targetComments.authorUserId,
		joinRecipient: (activityQuery) =>
			activityQuery.innerJoin(
				targetComments,
				eq(targetComments.id, comments.parentCommentId),
			) as unknown as typeof activityQuery,
		targetRow: comments,
		authorUserId: comments.authorUserId,
		activityFilter: and(
			ne(authors.id, targetComments.authorUserId),
			ne(targetComments.authorUserId, topics.ownerId),
			toNotTopicPostAuthorFilter(targetComments.authorUserId),
		),
	},
	{
		kind: "comment",
		recipientUserId: topicPosts.authorUserId,
		targetRow: comments,
		authorUserId: comments.authorUserId,
		activityFilter: and(ne(authors.id, topicPosts.authorUserId), ne(topicPosts.authorUserId, topics.ownerId)),
	},
]

/**
 * Loads the reactions and comments other people left on each recipient's Topics, Findings, published Podcast
 * Episodes, and Topic Posts, the reactions and replies to their comments, and the comments that mention them, all
 * between their own start and the end, by authors under no admin block and with no user block between them and the
 * recipient. A Topic Post's activity goes to its Topic's owner and to its author, once if they are one person. Each
 * read returns a recipient's newest rows and the newest row of each target, with how many rows the target has.
 */
export async function loadNotificationsEmailRows(
	loadOptions: LoadNotificationsEmailRowsOptions,
): Promise<NotificationsEmailRow[]> {
	const [reactionRows, commentRows] = await Promise.all([
		Promise.all(REACTION_READS.map((reactionRead) => loadReactionRows(reactionRead, loadOptions))),
		Promise.all(COMMENT_READS.map((commentRead) => loadCommentRows(commentRead, loadOptions))),
	])
	return [...reactionRows.flat(), ...commentRows.flat()]
}

// the rows of one read of reactions
async function loadReactionRows(
	{ kind, ...reactionRead }: (typeof REACTION_READS)[number],
	loadOptions: LoadNotificationsEmailRowsOptions,
): Promise<NotificationsEmailRow[]> {
	const { recipientUserId } = reactionRead
	const rankedRows = toRankedRows({ activityTable: reactions, activityRead: reactionRead, ...loadOptions })
	const reactionRows = await withActivityJoins(
		db
			.select({
				recipientUserId: sql<string>`${recipientUserId}`,
				...reactionEmailColumns,
				itemCount: toItemCount(rankedRows),
			})
			.from(reactions)
			.innerJoin(rankedRows, eq(rankedRows.activityId, reactions.id))
			.$dynamic(),
		reactionRead,
	).where(toShownRankFilter(rankedRows, recipientUserId))
	return reactionRows.map((reactionRow) => ({ ...reactionRow, kind, text: null }))
}

// the rows of one read of comments. a mention quotes its Comment's first line alone
async function loadCommentRows(
	{ kind, ...commentRead }: (typeof COMMENT_READS)[number],
	loadOptions: LoadNotificationsEmailRowsOptions,
): Promise<NotificationsEmailRow[]> {
	const { recipientUserId } = commentRead
	const rankedRows = toRankedRows({ activityTable: comments, activityRead: commentRead, ...loadOptions })
	const commentRows = await withActivityJoins(
		db
			.select({
				recipientUserId: sql<string>`${recipientUserId}`,
				...commentEmailColumns,
				itemCount: toItemCount(rankedRows),
			})
			.from(comments)
			.innerJoin(rankedRows, eq(rankedRows.activityId, comments.id))
			.$dynamic(),
		commentRead,
	).where(toShownRankFilter(rankedRows, recipientUserId))
	return commentRows.map((commentRow) => ({
		...commentRow,
		kind,
		text: kind === "mention" ? toCommentFirstLine(commentRow.text) : commentRow.text,
		reactionType: null,
	}))
}

// the table of the activity, the read of it, and the recipients and times to cover
type ToRankedRowsOptions = LoadNotificationsEmailRowsOptions & {
	activityTable: typeof reactions | typeof comments
	activityRead: ActivityRead
}

// every row of an activity read by its id and its recipient, with its rank among the recipient's rows and among its
// target's rows, newest first, and how many rows the target has
// biome-ignore lint/nursery/useExplicitReturnType: the subquery's type is drizzle's generated builder type
function toRankedRows({ activityTable, activityRead, recipientStarts, endAt }: ToRankedRowsOptions) {
	const { recipientUserId, authorUserId, activityFilter } = activityRead
	const newestFirstOrder = sql`order by ${activityTable.createdAt} desc, ${activityTable.id}`

	// the rows that count as one target: all of a Topic if the recipient owns it, and otherwise each Finding, Podcast
	// Episode, or Topic, because each has its own permission
	const targetPartition = sql`partition by ${recipientUserId}, ${topics.id},
		case when ${topics.ownerId} <> ${recipientUserId} then coalesce(${findings.id}, ${podcastEpisodes.id}) end`

	// each recipient with their own start. the earliest start lets the time index drop older rows first
	const startTimes = recipientStarts.map(({ startAt }) => startAt.getTime())
	const recipientStartRows = sql`unnest(${sql.param(recipientStarts.map(({ userId }) => userId))}::text[],
		${sql.param(recipientStarts.map(({ startAt }) => startAt.toISOString()))}::timestamptz[])
		as recipient_starts(user_id, start_at)`
	return withActivityJoins(
		db
			.select({
				activityId: sql<string>`${activityTable.id}`.as("activity_id"),
				recipientUserId: sql<string>`${recipientUserId}`.as("recipient_user_id"),
				recipientRank: sql<number>`row_number() over (partition by ${recipientUserId} ${newestFirstOrder})`.as(
					"recipient_rank",
				),
				targetRank: sql<number>`row_number() over (${targetPartition} ${newestFirstOrder})`.as("target_rank"),
				targetCount: sql<number>`count(*) over (${targetPartition})`.mapWith(Number).as("target_count"),
			})
			.from(activityTable)
			.$dynamic(),
		activityRead,
	)
		.innerJoin(
			recipientStartRows,
			sql`recipient_starts.user_id = ${recipientUserId} and ${activityTable.createdAt} > recipient_starts.start_at`,
		)
		.where(
			and(
				gt(activityTable.createdAt, new Date(Math.min(...startTimes))),
				lte(activityTable.createdAt, endAt),
				activityFilter,
				toShownEmailRowFilter(recipientUserId, authorUserId),
			),
		)
		.as("ranked_rows")
}

// a recipient's newest rows, and the newest row of each of their targets, which counts the target's rows
function toShownRankFilter(rankedRows: ReturnType<typeof toRankedRows>, recipientUserId: Column): SQL | undefined {
	return and(
		eq(rankedRows.recipientUserId, recipientUserId),
		or(lte(rankedRows.recipientRank, NEWEST_ROWS_PER_READ), eq(rankedRows.targetRank, 1)),
	)
}

// the target's row count on its newest row and 0 on its other rows, so a sum counts each target once
function toItemCount({ targetRank, targetCount }: ReturnType<typeof toRankedRows>): SQL<number> {
	return sql`case when ${targetRank} = 1 then ${targetCount} else 0 end`.mapWith(Number)
}

// the columns of a reaction or a comment that name what it is on
type EmailTargetRow = { findingId: Column; podcastEpisodeId: Column; topicId: Column; postId: Column }

// an activity read joined to its recipient, its author, and its target
function withActivityJoins<ActivityQuery extends PgSelect>(
	activityQuery: ActivityQuery,
	{ joinRecipient, targetRow, authorUserId }: ActivityRead,
): ActivityQuery {
	return withEmailTarget(joinRecipient ? joinRecipient(activityQuery) : activityQuery, targetRow, authorUserId)
}

// an activity read joined to its author, under no admin block, and to what the row hangs on: a Topic, or a Finding,
// a Podcast Episode, or a Topic Post of one
function withEmailTarget<ActivityQuery extends PgSelect>(
	activityQuery: ActivityQuery,
	targetRow: EmailTargetRow,
	authorUserId: Column,
): ActivityQuery {
	return activityQuery
		.innerJoin(authors, and(eq(authors.id, authorUserId), isNull(authors.adminBlockedAt)))
		.leftJoin(findings, eq(findings.id, targetRow.findingId))
		.leftJoin(resources, eq(resources.id, findings.resourceId))
		.leftJoin(podcastEpisodes, eq(podcastEpisodes.id, targetRow.podcastEpisodeId))
		.leftJoin(topicPosts, eq(topicPosts.id, targetRow.postId))
		.innerJoin(
			topics,
			sql`${topics.id} = coalesce(${targetRow.topicId}, ${findings.topicId}, ${podcastEpisodes.topicId}, ${topicPosts.topicId})`,
		) as unknown as ActivityQuery
}

// activity the recipient may read: on a Finding that is shown or a published Podcast Episode, with no user block
// between them and the author
function toShownEmailRowFilter(recipientUserId: Column, authorUserId: Column): SQL | undefined {
	return and(
		isFindingShown,
		sql`(${podcastEpisodes.id} is null or ${podcastEpisodes.status} = 'published')`,
		toNoUserBlockBetweenFilter(recipientUserId, authorUserId),
	)
}
