// the unread note badge counts. what changed in a note since a user last opened it, and the read that clears it
import type { NoteBadge, NotePageTotal } from "@carlnotes/contracts/notes"
import {
	and,
	count,
	eq,
	exists,
	gt,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm"
import { union } from "drizzle-orm/pg-core"
import { readBadgeCache } from "./badgeCache"
import { toNotUserBlockedAuthorFilter } from "./contentFilters"
import { db } from "./index"
import { noteComments, noteReads, notes } from "./schema/notes"
import { teamMembers, teams } from "./schema/teams"
import { teamTopics } from "./schema/teamTopics"
import { topics } from "./schema/topics"

const NOTE_BADGES_PAGE_SIZE = 50

type NoteBadgePage = { badges: NoteBadge[]; totals?: NotePageTotal[]; nextNoteId: string | null }

/** Cache only the initial page and its totals. Read continuations outside the shared cache. */
export async function loadNoteBadges(
	userId: string | null,
	version?: string,
	afterNoteId?: string,
): Promise<NoteBadgePage> {
	if (!userId) {
		return { badges: [], totals: [], nextNoteId: null }
	}

	// Keep the initial page in a separate namespace from legacy arrays.
	const read = async (): Promise<NoteBadgePage> => loadPageNoteBadges(userId, afterNoteId)
	return afterNoteId ? read() : readBadgeCache("noteBadgePage", userId, read, version)
}

// the note badges on a user's pages
async function loadPageNoteBadges(userId: string, afterNoteId?: string): Promise<NoteBadgePage> {
	// Read active memberships once for the note filter and the page labels.
	const memberships = await db
		.select({ teamId: teamMembers.teamId })
		.from(teamMembers)
		.where(and(eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)))
	const teamIds = memberships.map(({ teamId }) => teamId)
	if (!teamIds.length) {
		return { badges: [], totals: [], nextNoteId: null }
	}

	// Keep owned and shared Topic IDs in the database, even for Teams with no unread notes.
	const ownedTopics = db.select({ id: topics.id }).from(topics).where(inArray(topics.teamId, teamIds))
	const sharedTopics = db.select({ id: teamTopics.topicId }).from(teamTopics).where(inArray(teamTopics.teamId, teamIds))
	const pageFilter = or(
		inArray(notes.teamId, teamIds),
		inArray(notes.topicId, ownedTopics),
		inArray(notes.topicId, sharedTopics),
	)
	const isViewable = or(ne(notes.visibility, "private"), eq(notes.ownerUserId, userId))

	// only a note with an unread edit or an unread comment can hold a badge
	const unreadEditFilter = toUnreadEditFilter({
		userId: sql`${userId}`,
		bodyEditedAt: notes.bodyEditedAt,
		lastEditorUserId: notes.lastEditorUserId,
	})
	const unreadCommentQuery = db
		.select({ noteId: noteComments.noteId })
		.from(noteComments)
		.where(and(eq(noteComments.noteId, notes.id), toUnreadCommentFilter(userId)))
	const hasUnreadChange = or(unreadEditFilter, exists(unreadCommentQuery))

	// the notes that hold something unread, with the user's own read time beside each
	const readJoin = and(eq(noteReads.noteId, notes.id), eq(noteReads.userId, userId))
	const visible = and(pageFilter, isViewable)
	const pageQuery = db
		.select({
			id: notes.id,
			name: notes.name,
			topicId: notes.topicId,
			teamId: notes.teamId,
			topicName: topics.name,
			teamName: teams.name,
			bodyEditedAt: notes.bodyEditedAt,
			lastEditorUserId: notes.lastEditorUserId,
			readAt: noteReads.readAt,
		})
		.from(notes)
		.leftJoin(noteReads, readJoin)
		.leftJoin(topics, eq(topics.id, notes.topicId))
		.leftJoin(teams, eq(teams.id, notes.teamId))
		.where(and(visible, hasUnreadChange, afterNoteId ? gt(notes.id, afterNoteId) : undefined))
		.orderBy(notes.id)
		.limit(NOTE_BADGES_PAGE_SIZE + 1)

	// Count all visible unread changes once per owning page. Joined Teams share the same Topic total.
	const [rows, pageCounts] = await Promise.all([
		pageQuery,
		afterNoteId ? undefined : loadPageNoteTotals(userId, visible, unreadEditFilter),
	])
	const unreadNotes = rows.slice(0, NOTE_BADGES_PAGE_SIZE)
	const nextNoteId = rows.length > NOTE_BADGES_PAGE_SIZE ? (unreadNotes.at(-1)?.id ?? null) : null

	// Include every page with unread changes in the totals, even beyond the first 50 notes.
	const topicIds = [
		...new Set([...(pageCounts ?? []), ...unreadNotes].flatMap(({ topicId }) => (topicId ? [topicId] : []))),
	]
	const [teamIdsByTopicId, unreadCommentsByNoteId] = await Promise.all([
		loadTopicTeams(teamIds, topicIds),
		loadUnreadCommentCounts(
			userId,
			unreadNotes.map(({ id }) => id),
		),
	])
	const totals = pageCounts?.map((total) => ({ ...total, teamIds: toPageTeamIds(total, teamIdsByTopicId) }))

	// a note with no updates is filtered out
	const noteBadges: NoteBadge[] = []
	for (const unreadNote of unreadNotes) {
		const unreadEdits = toUnreadEdits(userId, unreadNote)
		const unreadComments = unreadCommentsByNoteId.get(unreadNote.id) ?? 0
		if (unreadEdits === 0 && unreadComments === 0) {
			continue
		}
		noteBadges.push({
			noteId: unreadNote.id,
			topicId: unreadNote.topicId,
			teamId: unreadNote.teamId,
			teamIds: toPageTeamIds(unreadNote, teamIdsByTopicId),
			noteName: unreadNote.name,
			pageName: unreadNote.topicName ?? unreadNote.teamName ?? "",
			unreadEdits,
			unreadComments,
		})
	}
	return { badges: noteBadges, totals, nextNoteId }
}

// Count each unread note once, including comment-only notes whose body has never been edited.
async function loadPageNoteTotals(userId: string, visible: SQL | undefined, unreadEditFilter: SQL | undefined) {
	// Count comments in SQL without sending a list of every unread note ID.
	const unreadComments = db
		.select({ count: count() })
		.from(noteComments)
		.where(and(eq(noteComments.noteId, notes.id), toUnreadCommentFilter(userId)))
	const changes = db
		.select({
			topicId: notes.topicId,
			teamId: notes.teamId,
			hasEdit: sql<boolean>`(${unreadEditFilter})`.as("has_edit"),
			commentCount: sql<number>`(${unreadComments})`.as("comment_count"),
		})
		.from(notes)
		.leftJoin(noteReads, and(eq(noteReads.noteId, notes.id), eq(noteReads.userId, userId)))
		.where(visible)
		.as("note_changes")

	// Group only notes with an unread edit or comment.
	return db
		.select({
			topicId: changes.topicId,
			teamId: changes.teamId,
			noteCount: count(),
			unreadEdits: sql<number>`(count(*) filter (where ${changes.hasEdit}))::int`,
			unreadComments: sql<number>`sum(${changes.commentCount})::int`,
		})
		.from(changes)
		.where(or(eq(changes.hasEdit, true), gt(changes.commentCount, 0)))
		.groupBy(changes.topicId, changes.teamId)
}

/**
 * Save a note as read by a user, which takes both of its counts to zero.
 */
export async function saveNoteRead(userId: string, noteId: string): Promise<void> {
	// the save moves forward on every open
	await db
		.insert(noteReads)
		.values({ noteId, userId })
		.onConflictDoUpdate({ target: [noteReads.noteId, noteReads.userId], set: { readAt: new Date() } })
}

/**
 * Whether the body changed since the user last read it, counted once per note however many edits it took.
 */
export function toUnreadEdits(
	userId: string,
	note: { bodyEditedAt: Date | null; lastEditorUserId: string | null; readAt: Date | null },
): number {
	// a note nobody has edited yet has nothing to view
	if (!note.bodyEditedAt) {
		return 0
	}

	// a user is never badged for their own edits
	if (note.lastEditorUserId === userId) {
		return 0
	}

	// counts when the note was never opened, or when the edit came after the last save
	return !note.readAt || note.bodyEditedAt > note.readAt ? 1 : 0
}

/**
 * Loads how many unread note edits and comments each given user has, summed across every note they may see, in one
 * grouped read. A user with none is left out.
 */
export async function loadNoteCounts(userIds: string[]): Promise<Map<string, number>> {
	// each user's active teams
	const memberTeams = db.$with("member_teams").as(
		db
			.select({ userId: teamMembers.userId, teamId: teamMembers.teamId })
			.from(teamMembers)
			.where(and(inArray(teamMembers.userId, userIds), eq(teamMembers.isActive, true))),
	)

	// a note the user may see, with what its edit count reads. a private note is its owner's alone
	const viewableNoteColumns = {
		userId: memberTeams.userId,
		noteId: notes.id,
		bodyEditedAt: notes.bodyEditedAt,
		lastEditorUserId: notes.lastEditorUserId,
	}
	const isViewable = or(ne(notes.visibility, "private"), eq(notes.ownerUserId, memberTeams.userId))

	// the notes on each user's pages, each once however many of the user's teams hold its page: the teams' own notes,
	// and the notes of the topics that those teams own or hold a share of
	const viewableNotes = db
		.$with("viewable_notes")
		.as(
			union(
				db
					.select(viewableNoteColumns)
					.from(memberTeams)
					.innerJoin(notes, eq(notes.teamId, memberTeams.teamId))
					.where(isViewable),
				db
					.select(viewableNoteColumns)
					.from(memberTeams)
					.innerJoin(topics, eq(topics.teamId, memberTeams.teamId))
					.innerJoin(notes, eq(notes.topicId, topics.id))
					.where(isViewable),
				db
					.select(viewableNoteColumns)
					.from(memberTeams)
					.innerJoin(teamTopics, eq(teamTopics.teamId, memberTeams.teamId))
					.innerJoin(notes, eq(notes.topicId, teamTopics.topicId))
					.where(isViewable),
			),
		)

	// the comments a note received from somebody else since the user last read it
	const unreadCommentCountQuery = db
		.select({ unreadCommentCount: count() })
		.from(noteComments)
		.where(and(eq(noteComments.noteId, viewableNotes.noteId), toUnreadCommentFilter(viewableNotes.userId)))

	// a user's count: their notes with an unread edit, plus every note's unread comments
	const unreadEditCount = sql`count(*) filter (where ${toUnreadEditFilter(viewableNotes)})`
	const unreadCommentCount = sql`coalesce(sum((${unreadCommentCountQuery})), 0)`

	// sum each user's notes against their own read time of each
	const noteCountRows = await db
		.with(memberTeams, viewableNotes)
		.select({
			userId: viewableNotes.userId,
			noteCount: sql<number>`(${unreadEditCount} + ${unreadCommentCount})::int`,
		})
		.from(viewableNotes)
		.leftJoin(noteReads, and(eq(noteReads.noteId, viewableNotes.noteId), eq(noteReads.userId, viewableNotes.userId)))
		.groupBy(viewableNotes.userId)
	return new Map(noteCountRows.flatMap(({ userId, noteCount }) => (noteCount > 0 ? [[userId, noteCount]] : [])))
}

// the rule of `toUnreadEdits` as a filter on a user's note beside their read of it: somebody else's edit that the
// user has not opened the note since
function toUnreadEditFilter(viewableNote: {
	userId: SQLWrapper
	bodyEditedAt: SQLWrapper
	lastEditorUserId: SQLWrapper
}): SQL | undefined {
	return and(
		isNotNull(viewableNote.bodyEditedAt),
		sql`${viewableNote.lastEditorUserId} is distinct from ${viewableNote.userId}`,
		or(isNull(noteReads.readAt), gt(viewableNote.bodyEditedAt, noteReads.readAt)),
	)
}

// the teams a note's page belongs to. a team note has its own, a topic note has every team holding the topic
function toPageTeamIds(
	note: { topicId: string | null; teamId: string | null },
	teamIdsByTopicId: Map<string, string[]>,
): string[] {
	if (note.topicId) {
		return teamIdsByTopicId.get(note.topicId) ?? []
	}
	return note.teamId ? [note.teamId] : []
}

// Load the owning Team first, then any additional Teams sharing the same unread Topic.
async function loadTopicTeams(teamIds: string[], topicIds: string[]): Promise<Map<string, string[]>> {
	const teamIdsByTopicId = new Map<string, string[]>()
	if (!topicIds.length) {
		return teamIdsByTopicId
	}
	// Use a single array parameter for each set of unread Topic IDs.
	const unreadTopicIds = sql`any(${sql.param(topicIds)}::text[])`
	const owned = db
		.select({ topicId: topics.id, teamId: topics.teamId })
		.from(topics)
		.where(and(inArray(topics.teamId, teamIds), eq(topics.id, unreadTopicIds)))
	// Read matching shares with the owning Teams in one round trip.
	const shared = db
		.select({ topicId: teamTopics.topicId, teamId: teamTopics.teamId })
		.from(teamTopics)
		.where(and(inArray(teamTopics.teamId, teamIds), eq(teamTopics.topicId, unreadTopicIds)))
	const assignments = await owned.unionAll(shared)

	// Count a Team only once when it holds both kinds of access.
	for (const topicRow of assignments) {
		const topicTeamIds = teamIdsByTopicId.get(topicRow.topicId) ?? []
		if (topicRow.teamId && !topicTeamIds.includes(topicRow.teamId)) {
			teamIdsByTopicId.set(topicRow.topicId, [...topicTeamIds, topicRow.teamId])
		}
	}

	return teamIdsByTopicId
}

// how many comments each note received since the user last read it, their own and their blocked people's left out
async function loadUnreadCommentCounts(userId: string, noteIds: string[]): Promise<Map<string, number>> {
	if (noteIds.length === 0) {
		return new Map()
	}

	// count each note's comments from somebody else after the read time
	const commentRows = await db
		.select({ noteId: noteComments.noteId, unread: count() })
		.from(noteComments)
		.leftJoin(noteReads, and(eq(noteReads.noteId, noteComments.noteId), eq(noteReads.userId, userId)))
		.where(and(inArray(noteComments.noteId, noteIds), toUnreadCommentFilter(userId)))
		.groupBy(noteComments.noteId)
	return new Map(commentRows.map((commentRow) => [commentRow.noteId, commentRow.unread]))
}

// a comment by somebody other than the user after their read of its note, a blocked person's left out. a closed
// account leaves a null author, which counts. the read time is the note_reads row that the query joins
function toUnreadCommentFilter(userId: string | SQLWrapper): SQL | undefined {
	return and(
		or(isNull(noteComments.authorUserId), ne(noteComments.authorUserId, userId)),
		toNotUserBlockedAuthorFilter(userId, noteComments.authorUserId),
		or(isNull(noteReads.readAt), gt(noteComments.createdAt, noteReads.readAt)),
	)
}
