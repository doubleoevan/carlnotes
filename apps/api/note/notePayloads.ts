// the note payloads: a page's note list, one visible note shaped for the api, one opened note with its body and
// version, and a note created on a page
import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import type { Note, NoteResponse, NotesResponse } from "@carlnotes/contracts/notes"
import { type TableQuery, toSortedRows } from "@carlnotes/contracts/pagination"
import { type DbHandle, db } from "@carlnotes/db"
import { toUnreportedFilter } from "@carlnotes/db/contentFilters"
import { notes } from "@carlnotes/db/schema/notes"
import { users } from "@carlnotes/db/schema/users"
import { and, asc, count, desc, eq, inArray, or, type SQL, sql } from "drizzle-orm"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toJsonCursor, toTimedRowCursorFilter } from "../cursors"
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

// the notes a cursor page holds unless its read names another size
const NOTES_PAGE_SIZE = 50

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

// a page's visible notes counted in all and by visibility
type NoteCounts = { totalCount: number; visibilityCounts: Record<NoteRow["visibility"], number> }

// count the filtered notes by visibility, without reading the notes themselves
async function readNoteCounts(handle: DbHandle, notesFilter: SQL | undefined): Promise<NoteCounts> {
	const visibilityCountRows = await handle
		.select({ visibility: notes.visibility, noteCount: count() })
		.from(notes)
		.where(notesFilter)
		.groupBy(notes.visibility)

	// each visibility's count, and the total that sums them
	const visibilityCounts = toNoteVisibilityCounts(visibilityCountRows)
	return { visibilityCounts, totalCount: visibilityCounts.private + visibilityCounts.team + visibilityCounts.public }
}

// a visibility and how many notes of it a row counts
type NoteVisibilityCountRow = { visibility: NoteRow["visibility"]; noteCount: number }

// add up the rows' note counts by visibility, every visibility starting at zero
function toNoteVisibilityCounts(visibilityCountRows: NoteVisibilityCountRow[]): NoteCounts["visibilityCounts"] {
	const visibilityCounts = { private: 0, team: 0, public: 0 }
	for (const { visibility, noteCount } of visibilityCountRows) {
		visibilityCounts[visibility] += noteCount
	}
	return visibilityCounts
}

// Count and sort lightweight keys before joining this page's authors.
async function readNoteIndex(
	handle: DbHandle,
	filter: SQL | undefined,
	pageSize: number,
	{ page: pageIndex = 0, sortKey, descending }: TableQuery,
) {
	// Date and visibility use database windows. Names need the shared locale comparator.
	if (sortKey !== "name") {
		const { visibilityCounts, totalCount } = await readNoteCounts(handle, filter)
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

	// count the index by visibility, then take this page's ids in name order
	const visibilityCounts = toNoteVisibilityCounts(index.map(({ visibility }) => ({ visibility, noteCount: 1 })))
	const sortedNoteRows = toSortedRows({ rows: index, valueOfRow: (row) => row.name, isDescending: !!descending })
	const start = toPageOffset(index.length)
	const orderedNoteIds = sortedNoteRows.slice(start, start + pageSize).map((row) => row.id)
	return { orderedNoteIds, totalCount: index.length, visibilityCounts, start: 0, order: undefined }

	// the first row of the page asked for, or of the last page if the list is shorter
	function toPageOffset(totalCount: number): number {
		return toShownPageIndex({ page: pageIndex, totalCount, pageSize }) * pageSize
	}
}

/**
 * Loads the notes payload for a page, the visible notes newest first, or null if the user may not see the page. A table
 * query reads one table page. Without one the read takes one cursor page, and a first cursor page counts the notes too.
 */
export async function loadNotesPayload(
	userId: string | null,
	page: NotePage,
	options: NotesPayloadOptions = {},
): Promise<NotesResponse | null> {
	// no visible page means no note at all, though an admin still reads one they could not otherwise open
	const pageAccess = await loadPageAccess(userId, page)
	if (!pageAccess.canSeePage && !pageAccess.isAdmin) {
		return null
	}

	// apply every visibility rule before the limit, and count on a table page or a first cursor page
	const { cursor: noteCursorText, pageSize, noteId, cursorPageSize = NOTES_PAGE_SIZE } = options
	const notesFilter = toNotesFilter({ page, userId, pageAccess, noteCursorText, noteId })
	const shouldCountNotes = Boolean(pageSize) || (!noteCursorText && !noteId)

	// read the counts and visible notes from the same snapshot
	const readNotes = (handle: DbHandle): Promise<NoteListPage> =>
		readNoteListPage({ handle, notesFilter, tableQuery: options, cursorPageSize, shouldCountNotes })
	const { noteCounts, orderedNoteIds, noteRows } = shouldCountNotes
		? await db.transaction(readNotes, { isolationLevel: "repeatable read", accessMode: "read only" })
		: await readNotes(db)

	// the page's own rows, in the table's name order if it sorts by name
	const visibleNotes = noteRows
		.slice(0, pageSize ?? cursorPageSize)
		.filter((noteRow) => canSeeNote(userId, noteRow, pageAccess))
	if (orderedNoteIds) {
		const order = new Map(orderedNoteIds.map((id, i) => [id, i]))
		visibleNotes.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
	}

	// the cursor keeps the database's timestamp precision, so two edits in one millisecond stay apart
	const lastNote = visibleNotes.at(-1)
	const hasNextPage = !pageSize && noteRows.length > cursorPageSize
	return {
		...(noteCounts ? { totalCount: noteCounts.totalCount, visibilityCounts: noteCounts.visibilityCounts } : {}),
		nextCursor: hasNextPage && lastNote ? toJsonCursor({ at: lastNote.at, id: lastNote.id }) : undefined,
		pageName: page.kind === "topic" ? page.topic.name : page.team.name,
		creatableVisibilities: creatableNoteVisibilities(userId, pageAccess),
		notes: visibleNotes.map((noteRow) => toNote(noteRow, userId, pageAccess, noteRow.ownerUsername)),
	}
}

// what a notes read names: a table page, a cursor page and how many notes it holds, or one note by id
type NotesPayloadOptions = TableQuery & { cursor?: string; cursorPageSize?: number; noteId?: string }

// the page's notes the user may see, past the cursor if one is given, or the one note named
function toNotesFilter({
	page,
	userId,
	pageAccess,
	noteCursorText,
	noteId,
}: {
	page: NotePage
	userId: string | null
	pageAccess: PageAccess
	noteCursorText: string | undefined
	noteId: string | undefined
}): SQL | undefined {
	// the notes after the cursor's note in the newest-first order
	const { pageFilter, visibilityFilter } = noteFilters(page, userId, pageAccess)
	const beforeCursorFilter = toTimedRowCursorFilter({
		timedRowCursor: noteCursorText ? parseJsonCursor(timedRowCursor, noteCursorText) : null,
		timeColumn: notes.updatedAt,
		idColumn: notes.id,
		direction: "before",
	})

	// a signed-in user's list leaves out the notes they reported
	const reportFilter = userId ? toUnreportedFilter(userId, "note", notes.id) : undefined
	return and(pageFilter, visibilityFilter, reportFilter, beforeCursorFilter, noteId ? eq(notes.id, noteId) : undefined)
}

// a listed note with its owner's name and the timestamp a cursor names
type NoteListPageRow = NoteListRow & { ownerUsername: string | null; at: string }

// one page read: the counts if it counts, a name-sorted table's ids in order, and the rows
type NoteListPage = {
	noteCounts: NoteCounts | undefined
	orderedNoteIds: string[] | undefined
	noteRows: NoteListPageRow[]
}

// read the counts if asked, then one page of notes with their owners' names. a cursor page reads one row past its size
async function readNoteListPage({
	handle,
	notesFilter,
	tableQuery,
	cursorPageSize,
	shouldCountNotes,
}: {
	handle: DbHandle
	notesFilter: SQL | undefined
	tableQuery: TableQuery
	cursorPageSize: number
	shouldCountNotes: boolean
}): Promise<NoteListPage> {
	// a table page sorts its keys and counts first, and a first cursor page only counts
	const { pageSize } = tableQuery
	const noteIndex = pageSize ? await readNoteIndex(handle, notesFilter, pageSize, tableQuery) : undefined
	const noteCounts = noteIndex ?? (shouldCountNotes ? await readNoteCounts(handle, notesFilter) : undefined)
	const orderedNoteIds = noteIndex?.orderedNoteIds

	// the page's rows, joined to their owners
	const noteRows = await handle
		.select({ ...noteListColumns, ownerUsername: users.username, at: toCursorTimestamp(notes.updatedAt) })
		.from(notes)
		.leftJoin(users, eq(users.id, notes.ownerUserId))
		.where(and(notesFilter, orderedNoteIds ? inArray(notes.id, orderedNoteIds) : undefined))
		.orderBy(...(noteIndex?.order ? [noteIndex.order] : []), desc(notes.updatedAt), desc(notes.id))
		.limit(pageSize ?? cursorPageSize + 1)
		.offset(noteIndex?.start ?? 0)

	// the counts, the name order, and the rows
	return { noteCounts, orderedNoteIds, noteRows }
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
