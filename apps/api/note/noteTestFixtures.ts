// the rows the stubbed connection pool returns in the note route tests: one team note the signed-in user may edit, its
// team, the user's membership, and their access row, each replaceable per test, and a page's note list read by cursor.
// only tests import it
import { FREE_USER_ACCESS_ROW, type SentQuery, toTableRow } from "@carlnotes/db/connectionPoolStub"
import { notes } from "@carlnotes/db/schema/notes"

// the note every route test opens: a team note at version 3 with a saved body
export const TEST_NOTE_ID = "n1"
export const TEST_NOTE_HTML = "<p>one</p>"
export const TEST_NOTE_VERSION = 3

// the note's columns as the notes table stores them
const TEST_NOTE_COLUMNS = {
	id: TEST_NOTE_ID,
	teamId: "team-1",
	name: "Beans",
	visibility: "team" as const,
	ownerUserId: "user-2",
	html: TEST_NOTE_HTML,
	version: TEST_NOTE_VERSION,
	lastEditorUserId: "user-2",
	bodyEditedAt: "2026-08-30T10:00:00.000Z",
	createdAt: "2026-08-01T00:00:00.000Z",
	updatedAt: "2026-08-30T10:00:00.000Z",
}

// the note row as the notes table stores it, and the same note with public visibility
const TEST_NOTE_ROW = toTableRow(notes, TEST_NOTE_COLUMNS)
export const TEST_PUBLIC_NOTE_ROW = toTableRow(notes, { ...TEST_NOTE_COLUMNS, visibility: "public" })

// the note's team page, private by default, and its public twin
const TEST_TEAM_ROW = ["team-1", false, "Reading Club"]
export const TEST_PUBLIC_TEAM_ROW = ["team-1", true, "Reading Club"]

// the rows a test replaces: the note, its team, the user's membership on it, and the user's access row
export type NoteTableRows = Partial<Record<"notes" | "teams" | "team_members" | "users", unknown[][]>>

/**
 * Returns the rows that open a note for the signed-in user: the note, its team page, the membership, and the access
 * row, each one the caller's own row if given. Any other query gets the rows the caller gives for it, or none.
 */
export function toNoteQueryRows(
	sentQuery: SentQuery,
	otherRows: (sentQuery: SentQuery) => unknown[] = () => [],
	tableRows: NoteTableRows = {},
): unknown[] {
	// the note row itself, read without a join or a count
	const { text } = sentQuery
	const isNoteRowRead = text.startsWith("select") && text.includes('from "notes"') && !/join|count\(/.test(text)
	if (isNoteRowRead) {
		return tableRows.notes ?? [TEST_NOTE_ROW]
	}

	// the team page, and the user's active membership on it
	if (text.includes('from "teams"')) {
		return tableRows.teams ?? [TEST_TEAM_ROW]
	}
	if (text.includes('from "team_members"')) {
		return tableRows.team_members ?? [["member"]]
	}

	// the user's access row, a plain free user
	if (text.includes('from "users"') && !text.includes("join")) {
		return tableRows.users ?? [FREE_USER_ACCESS_ROW]
	}
	return otherRows(sentQuery)
}

// a note on a page's list, with the microsecond time its cursor names
export type TestListedNote = { id: string; visibility: "private" | "team" | "public"; at: string }

// a cursor time as a list read sends it, to the microsecond
const CURSOR_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/

/**
 * Returns what the database returns a page's note list reads from the given notes: the counts by visibility for a count
 * read, and for the list read the notes newest first after its cursor, up to its limit, each with its owner's name.
 */
export function toListedNoteRows(sentQuery: SentQuery, listedNotes: TestListedNote[]): unknown[][] {
	// a count read groups the notes by visibility
	const { text, values } = sentQuery
	if (text.includes("count(")) {
		const visibilities = [...new Set(listedNotes.map((listedNote) => listedNote.visibility))]
		return visibilities.map((visibility) => [
			visibility,
			listedNotes.filter((listedNote) => listedNote.visibility === visibility).length,
		])
	}
	if (!text.includes('join "users"')) {
		return []
	}

	// the notes newest first, after the cursor's note if the read names one
	const cursorTimeIndex = values.findIndex(
		(boundValue) => typeof boundValue === "string" && CURSOR_TIME_PATTERN.test(boundValue),
	)
	const cursorNote =
		cursorTimeIndex < 0 ? null : { at: String(values[cursorTimeIndex]), id: String(values[cursorTimeIndex + 1]) }
	const newestListedNotes = listedNotes.toSorted((first, second) => compareListedNotes(second, first))
	const pastCursorNotes = cursorNote
		? newestListedNotes.filter((listedNote) => compareListedNotes(listedNote, cursorNote) < 0)
		: newestListedNotes

	// up to the read's limit, in the list read's columns
	const limitParameter = Number(/ limit \$(\d+)/.exec(text)?.[1])
	const listedNoteLimit = Number(values[limitParameter - 1])
	return pastCursorNotes
		.slice(0, listedNoteLimit)
		.map(({ id, visibility, at }) => [id, null, "team-1", `${id} name`, visibility, "user-2", at, at, "vienna", at])
}

// order two notes by time, then by id, as the list's row comparison does
function compareListedNotes(
	first: Pick<TestListedNote, "at" | "id">,
	second: Pick<TestListedNote, "at" | "id">,
): number {
	return first.at === second.at ? first.id.localeCompare(second.id) : first.at.localeCompare(second.at)
}
