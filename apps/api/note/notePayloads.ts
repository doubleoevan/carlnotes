// the note payloads: a page's note list, one visible note shaped for the api, one opened note with its body and
// version, and a note created on a page
import type { Note, NoteResponse, NotesResponse } from "@carlnotes/contracts/notes"
import { type TableQuery, toSortedRows } from "@carlnotes/contracts/pagination"
import { type DbHandle, db } from "@carlnotes/db"
import { toUnreportedFilter } from "@carlnotes/db/contentFilters"
import { notes } from "@carlnotes/db/schema/notes"
import { users } from "@carlnotes/db/schema/users"
import { and, asc, count, desc, eq, inArray, or, type SQL, sql } from "drizzle-orm"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toJsonCursor } from "../cursors"
import { loadUsername } from "../usernames"
import {
	canDeleteNote,
	canEditNote,
	canSeeNote,
	creatableNoteVisibilities,
	loadNoteWithPage,
	loadPageAccess,
	type NotePage,
	type NoteRow,
	type PageAccess,
} from "./permissions"

// the columns a note list reads: everything but the body, which only an opened note loads
const noteListColumns = {
	id: notes.id,
	topicId: notes.topicId,
	teamId: notes.teamId,
	name: notes.name,
	visibility: notes.visibility,
	ownerUserId: notes.ownerUserId,
	createdAt: notes.createdAt,
	updatedAt: notes.updatedAt,
}
type NoteListRow = Pick<NoteRow, keyof typeof noteListColumns>

// a note the user may see, with its page and the user's access to that page
export type VisibleNote = { note: NoteRow; page: NotePage; access: PageAccess; userId: string | null }

/**
 * Loads the visible note with its page, or null if the user may not see the note.
 */
export async function loadVisibleNote(userId: string | null, noteId: string): Promise<VisibleNote | null> {
	// the row and its page. a note the user reported reads as missing to them
	const noteWithPage = await loadNoteWithPage(noteId, userId)
	if (!noteWithPage) {
		return null
	}

	// the page access decides the read
	const access = await loadPageAccess(userId, noteWithPage.page)
	if (!canSeeNote(userId, noteWithPage.note, access)) {
		return null
	}
	return { note: noteWithPage.note, page: noteWithPage.page, access, userId }
}

/**
 * Returns a visible note opened with its stored body and the version the next save names.
 */
export async function toNoteResponse(visibleNote: VisibleNote): Promise<NoteResponse> {
	const ownerUsername = await loadUsername(visibleNote.note.ownerUserId)
	return {
		...toNote(visibleNote.note, visibleNote.userId, visibleNote.access, ownerUsername),
		html: visibleNote.note.html,
		version: visibleNote.note.version,
	}
}

/**
 * Returns one note row shaped for the api.
 */
export function toNote(
	note: NoteListRow,
	userId: string | null,
	access: PageAccess,
	// the owner's current username, null once the account closed
	ownerUsername: string | null,
): Note {
	return {
		id: note.id,
		name: note.name,
		visibility: note.visibility,
		createdAt: note.createdAt.toISOString(),
		updatedAt: note.updatedAt.toISOString(),
		canEdit: canEditNote(userId, note, access),
		isNoteOwner: userId !== null && note.ownerUserId === userId,
		canDelete: canDeleteNote(userId, note, access),
		owner: ownerUsername ? { id: note.ownerUserId, username: ownerUsername } : null,
	}
}

export const NOTES_PAGE_SIZE = 50

// Apply the same page access to counts and returned rows.
function noteFilters(page: NotePage, userId: string | null, pageAccess: PageAccess) {
	const pageFilter = page.kind === "topic" ? eq(notes.topicId, page.topic.id) : eq(notes.teamId, page.team.id)
	const visibilityFilter = pageAccess.isAdmin
		? undefined
		: or(
				eq(notes.visibility, "public"),
				pageAccess.isHoldingTeamMember ? eq(notes.visibility, "team") : undefined,
				userId ? and(eq(notes.visibility, "private"), eq(notes.ownerUserId, userId)) : undefined,
			)
	return { pageFilter, visibilityFilter }
}

// Count and sort lightweight keys before joining this page's authors.
async function readNoteIndex(
	handle: DbHandle,
	filter: SQL | undefined,
	pageSize: number,
	{ page: pageIndex = 0, sortKey, descending }: TableQuery,
) {
	const visibilityCounts = { private: 0, team: 0, public: 0 }
	// Date and visibility use database windows. Names need the shared locale comparator.
	if (sortKey !== "name") {
		const counts = await handle
			.select({ visibility: notes.visibility, value: count() })
			.from(notes)
			.where(filter)
			.groupBy(notes.visibility)
		for (const row of counts) {
			visibilityCounts[row.visibility] = row.value
		}
		const totalCount = counts.reduce((total, row) => total + row.value, 0)
		const direction = !sortKey || descending ? desc : asc
		const column =
			sortKey === "visibility"
				? sql`case ${notes.visibility} when 'private' then 0 when 'public' then 1 else 2 end`
				: sql`date_trunc('milliseconds', ${notes.updatedAt})`
		return {
			visibilityCounts,
			totalCount,
			order: direction(column),
			start: toPageOffset(totalCount),
			orderedNoteIds: undefined,
		}
	}

	// Stable ties follow the original newest-first order.
	const index = await handle
		.select({ id: notes.id, visibility: notes.visibility, name: notes.name })
		.from(notes)
		.where(filter)
		.orderBy(desc(notes.updatedAt), desc(notes.id))
	for (const row of index) {
		visibilityCounts[row.visibility]++
	}
	const sortedNoteRows = toSortedRows({ rows: index, valueOfRow: (row) => row.name, isDescending: !!descending })
	const start = toPageOffset(index.length)
	const orderedNoteIds = sortedNoteRows.slice(start, start + pageSize).map((row) => row.id)
	return { orderedNoteIds, totalCount: index.length, visibilityCounts, start: 0, order: undefined }

	function toPageOffset(total: number): number {
		return Math.min(pageIndex, Math.max(0, Math.ceil(total / pageSize) - 1)) * pageSize
	}
}

/**
 * Loads the notes payload for a page, the visible notes newest first, or null if the user may not see the page.
 */
export async function loadNotesPayload(
	userId: string | null,
	page: NotePage,
	options: TableQuery & { cursor?: string; shouldLoadAllNotesForMcpView?: boolean; noteId?: string } = {},
): Promise<NotesResponse | null> {
	// no visible page means no note at all, though an admin still reads one they could not otherwise open
	const pageAccess = await loadPageAccess(userId, page)
	if (!pageAccess.canSeePage && !pageAccess.isAdmin) {
		return null
	}

	// apply every visibility rule before the limit
	const { pageFilter, visibilityFilter } = noteFilters(page, userId, pageAccess)
	const { cursor, shouldLoadAllNotesForMcpView, pageSize, noteId } = options
	const before = cursor ? parseJsonCursor(timedRowCursor, cursor) : null
	const beforeCursorFilter = before
		? sql`(${notes.updatedAt},${notes.id}) < (${before.at}::timestamptz,${before.id})`
		: undefined
	// a signed-in user's list leaves out the notes they reported
	const reportFilter = userId ? toUnreportedFilter(userId, "note", notes.id) : undefined
	const filter = and(
		pageFilter,
		visibilityFilter,
		reportFilter,
		beforeCursorFilter,
		noteId ? eq(notes.id, noteId) : undefined,
	)
	// read the counts and visible notes from the same snapshot
	const loadRows = async (handle: DbHandle) => {
		const table = pageSize ? await readNoteIndex(handle, filter, pageSize, options) : undefined
		const orderedNoteIds = table?.orderedNoteIds
		const query = handle
			.select({
				...noteListColumns,
				ownerUsername: users.username,
				at: toCursorTimestamp(notes.updatedAt),
			})
			.from(notes)
			.leftJoin(users, eq(users.id, notes.ownerUserId))
			.where(and(filter, orderedNoteIds ? inArray(notes.id, orderedNoteIds) : undefined))
			.orderBy(...(table?.order ? [table.order] : []), desc(notes.updatedAt), desc(notes.id))
		// load every visible note summary for local paging in the MCP view
		const noteRows = await (shouldLoadAllNotesForMcpView
			? query
			: query.limit(pageSize ?? NOTES_PAGE_SIZE + 1).offset(table?.start ?? 0))

		return { table, orderedNoteIds, noteRows }
	}
	const { table, orderedNoteIds, noteRows } = pageSize
		? await db.transaction(loadRows, { isolationLevel: "repeatable read", accessMode: "read only" })
		: await loadRows(db)
	// retain database timestamp precision when two edits share a millisecond
	const visibleNotes = (shouldLoadAllNotesForMcpView ? noteRows : noteRows.slice(0, NOTES_PAGE_SIZE)).filter((row) =>
		canSeeNote(userId, row, pageAccess),
	)
	if (orderedNoteIds) {
		const order = new Map(orderedNoteIds.map((id, i) => [id, i]))
		visibleNotes.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
	}
	const last = visibleNotes.at(-1)
	return {
		...(table ? { totalCount: table.totalCount, visibilityCounts: table.visibilityCounts } : {}),
		nextCursor:
			!shouldLoadAllNotesForMcpView && noteRows.length > NOTES_PAGE_SIZE && last
				? toJsonCursor({ at: last.at, id: last.id })
				: undefined,
		pageName: page.kind === "topic" ? page.topic.name : page.team.name,
		creatableVisibilities: creatableNoteVisibilities(userId, pageAccess),
		notes: visibleNotes.map((noteRow) => toNote(noteRow, userId, pageAccess, noteRow.ownerUsername)),
	}
}

/**
 * Creates one note on a page, or returns null outside the creator's creatable visibilities.
 */
export async function createNote(
	userId: string | null,
	page: NotePage,
	name: string,
	visibility: NoteRow["visibility"],
): Promise<Note | null> {
	// the visibility must be one the creator may use
	const access = await loadPageAccess(userId, page)
	if (!userId || !creatableNoteVisibilities(userId, access).includes(visibility)) {
		return null
	}

	// insert the note with an empty body at version 1, saved as edited by its creator
	const pageColumns = page.kind === "topic" ? { topicId: page.topic.id } : { teamId: page.team.id }
	const [noteRow] = await db
		.insert(notes)
		.values({
			...pageColumns,
			name,
			visibility,
			ownerUserId: userId,
			lastEditorUserId: userId,
			bodyEditedAt: new Date(),
		})
		.returning()
	return noteRow ? toNote(noteRow, userId, access, await loadUsername(userId)) : null
}
