// the note comment routes: the thread a page at a time, oldest first, a post behind edit access, and the author's own
// delete

import { toAvatarVersion } from "@carlnotes/contracts/avatars"
import type { NoteComment, NoteCommentsResponse } from "@carlnotes/contracts/notes"
import { noteCommentPayload } from "@carlnotes/contracts/payloads"
import { noteCommentsQuery } from "@carlnotes/contracts/routeShapes"
import { db } from "@carlnotes/db"
import { toNotUserBlockedAuthorFilter, toUnreportedFilter } from "@carlnotes/db/contentFilters"
import { noteComments } from "@carlnotes/db/schema/notes"
import { users } from "@carlnotes/db/schema/users"
import { trackEvent } from "@carlnotes/server/analytics"
import { zValidator } from "@hono/zod-validator"
import { and, desc, eq } from "drizzle-orm"
import { Hono } from "hono"
import type { z } from "zod"
import { type AppEnv, currentUser, toAnalyticsProperties } from "../currentUser"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toTimedRowCursorFilter, toTimedRowPage } from "../cursors"
import { toObjectionableCategory, toObjectionableContentResponse } from "../moderation"
import { toolCallerRateLimiter } from "../rateLimit"
import { toTermsOutdatedResponse } from "../termsAcceptance"
import { loadVisibleNote } from "./notePayloads"
import { canEditNote } from "./permissions"

// the comments a thread page holds, which is also the most a read may name
const NOTE_COMMENTS_PAGE_SIZE = 50

// what a read with a cursor this thread did not return gets
const INVALID_CURSOR_ERROR = { error: "That cursor is not one this thread returned." }

// a comment row with its author's name and avatar, null for a closed account
type NoteCommentRow = {
	id: string
	body: string
	createdAt: Date
	authorUserId: string | null
	// the author's name and avatar, from the user row joined to the comment
	username: string | null
	avatarSource: string | null
	avatarKey: string | null
}

// the fields the thread reads, from the comment row and the author joined to it, and the time a cursor names
const noteCommentColumns = {
	id: noteComments.id,
	body: noteComments.body,
	createdAt: noteComments.createdAt,
	authorUserId: noteComments.authorUserId,
	username: users.username,
	avatarSource: users.avatarSource,
	avatarKey: users.avatarKey,
	at: toCursorTimestamp(noteComments.createdAt),
}

// the comment's own columns, which a post takes back from its insert
const insertedNoteCommentColumns = {
	id: noteComments.id,
	body: noteComments.body,
	createdAt: noteComments.createdAt,
	authorUserId: noteComments.authorUserId,
}

// one comment as the thread renders it. the user may delete their own
function toNoteComment(noteCommentRow: NoteCommentRow, userId: string | null): NoteComment {
	// the author's profile identity, or null once the account closed
	const author =
		noteCommentRow.authorUserId && noteCommentRow.username
			? {
					userId: noteCommentRow.authorUserId,
					username: noteCommentRow.username,
					avatarSource: noteCommentRow.avatarSource,
					avatarVersion: toAvatarVersion(noteCommentRow),
				}
			: null
	return {
		id: noteCommentRow.id,
		body: noteCommentRow.body,
		createdAt: noteCommentRow.createdAt.toISOString(),
		author,
		canDelete: userId !== null && noteCommentRow.authorUserId === userId,
	}
}

// which note's thread to read, for whom, and the comment the page ends before, if any
type NoteCommentPageOptions = {
	noteId: string
	userId: string | null
	beforeNoteCommentCursor: z.infer<typeof timedRowCursor> | null
}

// one page of the note's thread: the newest comments before the cursor's comment, oldest first, with each author
// joined, and the cursor of the older ones. a signed-in user's thread leaves out the comments they reported and the
// ones by people they blocked before the limit
async function loadNoteComments({
	noteId,
	userId,
	beforeNoteCommentCursor,
}: NoteCommentPageOptions): Promise<NoteCommentsResponse> {
	const hiddenCommentFilter = userId
		? and(
				toUnreportedFilter(userId, "noteComment", noteComments.id),
				toNotUserBlockedAuthorFilter(userId, noteComments.authorUserId),
			)
		: undefined
	const beforeCursorFilter = toTimedRowCursorFilter({
		timedRowCursor: beforeNoteCommentCursor,
		timeColumn: noteComments.createdAt,
		idColumn: noteComments.id,
		direction: "before",
	})

	// the page's comments newest first, and one more if older ones remain
	const noteCommentRows = await db
		.select(noteCommentColumns)
		.from(noteComments)
		.leftJoin(users, eq(users.id, noteComments.authorUserId))
		.where(and(eq(noteComments.noteId, noteId), hiddenCommentFilter, beforeCursorFilter))
		.orderBy(desc(noteComments.createdAt), desc(noteComments.id))
		.limit(NOTE_COMMENTS_PAGE_SIZE + 1)

	// the page oldest first, and the cursor at its oldest comment if older ones remain
	const { pageRows: pageNoteCommentRows, nextCursor } = toTimedRowPage({
		pageRowsPlusOne: noteCommentRows,
		pageSize: NOTE_COMMENTS_PAGE_SIZE,
	})
	const comments = pageNoteCommentRows.reverse().map((noteCommentRow) => toNoteComment(noteCommentRow, userId))
	return { comments, nextCursor }
}

// which comment to delete, on which note, and by which author. a null author is an admin's delete of anyone's comment
type DeleteNoteCommentOptions = { noteCommentId: string; noteId: string; authorUserId: string | null }

/**
 * Deletes one comment on a note, the author's own or any for an admin. Returns the deleted rows, empty if none matched.
 */
export async function deleteNoteComment({
	noteCommentId,
	noteId,
	authorUserId,
}: DeleteNoteCommentOptions): Promise<{ id: string }[]> {
	return db
		.delete(noteComments)
		.where(
			and(
				eq(noteComments.id, noteCommentId),
				eq(noteComments.noteId, noteId),
				authorUserId === null ? undefined : eq(noteComments.authorUserId, authorUserId),
			),
		)
		.returning({ id: noteComments.id })
}

// the note comment routes. every access rejection is a 404, like the note routes
export const noteCommentsRoute = new Hono<AppEnv>()
	.get("/notes/:id/comments", zValidator("query", noteCommentsQuery), async (context) => {
		// a cursor this thread did not return reads nothing
		const { cursor: noteCommentCursorText } = context.req.valid("query")
		const beforeNoteCommentCursor =
			noteCommentCursorText === undefined ? null : parseJsonCursor(timedRowCursor, noteCommentCursorText)
		if (noteCommentCursorText !== undefined && !beforeNoteCommentCursor) {
			return context.json(INVALID_CURSOR_ERROR, 400)
		}

		// one page of the thread, for anyone who may read the note
		const visibleNote = await loadVisibleNote(currentUser(context), context.req.param("id"))
		if (!visibleNote) {
			return context.json({ error: "not found" }, 404)
		}
		const noteCommentPage = await loadNoteComments({
			noteId: visibleNote.note.id,
			userId: visibleNote.userId,
			beforeNoteCommentCursor,
		})
		return context.json(noteCommentPage)
	})
	.post("/notes/:id/comments", toolCallerRateLimiter, zValidator("json", noteCommentPayload), async (context) => {
		// a post takes edit access, the same gate as writing the body
		const visibleNote = await loadVisibleNote(currentUser(context), context.req.param("id"))
		const sessionUser = context.get("user")

		// a visitor, an unreadable note, and a user without edit access all see a missing note
		if (
			!visibleNote?.userId ||
			!sessionUser ||
			!canEditNote(visibleNote.userId, visibleNote.note, visibleNote.access)
		) {
			return context.json({ error: "not found" }, 404)
		}

		// a user who has not accepted the current Terms is asked to first
		const termsOutdatedResponse = toTermsOutdatedResponse(context)
		if (termsOutdatedResponse) {
			return termsOutdatedResponse
		}

		// a comment that reads as a violation is rejected in Carl's words before it is stored
		const { body } = context.req.valid("json")
		const objectionableCategory = await toObjectionableCategory({
			text: body,
			textKind: "a comment on a note",
			subjectKind: "noteComment",
			subjectId: visibleNote.note.id,
		})
		if (objectionableCategory) {
			return toObjectionableContentResponse(context, objectionableCategory)
		}

		// write the comment, and take the row back as the thread reads it
		const [insertedRow] = await db
			.insert(noteComments)
			.values({ noteId: visibleNote.note.id, authorUserId: visibleNote.userId, body })
			.returning(insertedNoteCommentColumns)

		// no row back means the note went between the access check and the write
		if (!insertedRow) {
			return context.json({ error: "not found" }, 404)
		}

		// the thread's one event, named after the note
		trackEvent("note_comment_added", visibleNote.userId, {
			...toAnalyticsProperties(context),
			noteId: visibleNote.note.id,
		})

		// the author is the session user, so the comment needs no read back
		const noteCommentRow: NoteCommentRow = {
			...insertedRow,
			username: sessionUser.username,
			avatarSource: sessionUser.avatarSource ?? null,
			avatarKey: sessionUser.avatarKey ?? null,
		}
		return context.json(toNoteComment(noteCommentRow, visibleNote.userId))
	})
	.delete("/notes/:id/comments/:commentId", async (context) => {
		// a delete is the author's or an admin's, on a note they may read
		const visibleNote = await loadVisibleNote(currentUser(context), context.req.param("id"))
		if (!visibleNote?.userId) {
			return context.json({ error: "not found" }, 404)
		}

		// the delete names the note and, for anyone but an admin, the author, so another user's comment id changes
		// nothing
		const deletedRows = await deleteNoteComment({
			noteCommentId: context.req.param("commentId"),
			noteId: visibleNote.note.id,
			authorUserId: visibleNote.access.isAdmin ? null : visibleNote.userId,
		})

		// no row means somebody else's comment, or one already gone
		if (deletedRows.length === 0) {
			return context.json({ error: "not found" }, 404)
		}
		return context.json({ ok: true })
	})
