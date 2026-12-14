// a page's note list read by cursor: one page and one row past it, the cursor that follows, the counts on the first
// page, the page size a read names, the one-note read, and the null of a page the user may not see
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { loadNotesPayload } from "./notePayloads"
import { type TestListedNote, toListedNoteRows } from "./noteTestFixtures"
import type { NotePage } from "./permissions"
import * as permissions from "./permissions"

// put the spies and the connection pool back after each test
afterEach(() => {
	mock.restore()
	restoreConnectionPool()
})

// a public team page a visitor may see
const TEAM_PAGE: NotePage = { kind: "team", team: { id: "team-1", isPublic: true, name: "Roasters" } }

// a hundred and twenty notes, three to a millisecond, and two of them at one microsecond, told apart by id
const LISTED_NOTES: TestListedNote[] = Array.from({ length: 120 }, (_, i) => ({
	id: `note-${String(i).padStart(3, "0")}`,
	visibility: i % 4 === 0 ? "team" : "public",
	at: `2026-11-01T00:00:${String(Math.floor(i / 3)).padStart(2, "0")}.000${String(i === 7 ? 0 : i % 3).padStart(3, "0")}Z`,
}))

// the visible notes newest first, as the database orders them
const NEWEST_VISIBLE_NOTE_IDS = LISTED_NOTES.filter((listedNote) => listedNote.visibility === "public")
	.toSorted((first, second) =>
		first.at === second.at ? second.id.localeCompare(first.id) : second.at.localeCompare(first.at),
	)
	.map((listedNote) => listedNote.id)

// a visitor's access to the page, and the list read over the visible notes
function stubVisibleNotes(): SentQuery[] {
	spyOn(permissions, "loadPageAccess").mockResolvedValue({
		canSeePage: true,
		isAdmin: false,
		isHoldingTeamMember: false,
		isPageOwner: false,
	})
	const visibleNotes = LISTED_NOTES.filter((listedNote) => listedNote.visibility === "public")
	return stubConnectionPool((sentQuery) => toListedNoteRows(sentQuery, visibleNotes))
}

// the limit a list read sent
function toListReadLimit(sentQueries: SentQuery[]): unknown {
	const listRead = sentQueries.find((sentQuery) => sentQuery.text.includes('join "users"'))
	const limitParameter = Number(/ limit \$(\d+)/.exec(listRead?.text ?? "")?.[1])
	return listRead?.values[limitParameter - 1]
}

test("a cursor read returns one page, and its cursors reach every visible note once, newest first", async () => {
	// the first page reads one row past fifty, and counts every visible note
	const sentQueries = stubVisibleNotes()
	const firstPage = await loadNotesPayload(null, TEAM_PAGE)
	expect(toListReadLimit(sentQueries)).toBe(51)
	expect(firstPage?.notes).toHaveLength(50)
	expect(firstPage?.totalCount).toBe(NEWEST_VISIBLE_NOTE_IDS.length)
	expect(firstPage?.visibilityCounts).toEqual({ private: 0, team: 0, public: NEWEST_VISIBLE_NOTE_IDS.length })

	// each later page follows the cursor without counting again, and the last has no cursor
	const noteIds = firstPage?.notes.map((note) => note.id) ?? []
	let nextCursor = firstPage?.nextCursor
	while (nextCursor) {
		const nextPage = await loadNotesPayload(null, TEAM_PAGE, { cursor: nextCursor })
		expect(nextPage?.notes.length).toBeLessThanOrEqual(50)
		expect(nextPage?.totalCount).toBeUndefined()

		// keep the page's notes and take its cursor
		noteIds.push(...(nextPage?.notes.map((note) => note.id) ?? []))
		nextCursor = nextPage?.nextCursor
	}

	// every visible note once, in the database's order
	expect(noteIds).toEqual(NEWEST_VISIBLE_NOTE_IDS)
	expect(sentQueries.filter((sentQuery) => sentQuery.text.includes("count("))).toHaveLength(1)
})

test("a cursor read of a named size reads one row past it", async () => {
	const sentQueries = stubVisibleNotes()
	const firstPage = await loadNotesPayload(null, TEAM_PAGE, { cursorPageSize: 20 })
	expect(toListReadLimit(sentQueries)).toBe(21)
	expect(firstPage?.notes.map((note) => note.id)).toEqual(NEWEST_VISIBLE_NOTE_IDS.slice(0, 20))
	expect(firstPage?.nextCursor).toBeString()
})

test("a one-note read counts nothing, and a page the user may not see reads no note", async () => {
	// the one note, with no count and no cursor
	const sentQueries = stubVisibleNotes()
	await loadNotesPayload(null, TEAM_PAGE, { noteId: "note-001" })
	expect(sentQueries.some((sentQuery) => sentQuery.text.includes("count("))).toBe(false)

	// a hidden page is null before any note is read
	mock.restore()
	spyOn(permissions, "loadPageAccess").mockResolvedValue({
		canSeePage: false,
		isAdmin: false,
		isHoldingTeamMember: false,
		isPageOwner: false,
	})
	const hiddenPageQueries = stubConnectionPool()
	expect(await loadNotesPayload(null, TEAM_PAGE)).toBeNull()
	expect(hiddenPageQueries).toHaveLength(0)
})
