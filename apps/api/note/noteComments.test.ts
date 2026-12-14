// the note comment routes: the thread's shape, its pages and cursors, the post behind edit access, the author's own
// delete, a blocked author's comment left out of the blocker's thread, and the 400 a bad body or cursor gets before any
// query
import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toSqliteRows,
} from "@carlnotes/db/connectionPoolStub"
import { Hono } from "hono"
import type { AppEnv } from "../currentUser"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { noteCommentsRoute } from "./noteComments"
import { TEST_NOTE_ID, TEST_PUBLIC_NOTE_ROW, TEST_PUBLIC_TEAM_ROW, toNoteQueryRows } from "./noteTestFixtures"

// put the connection pool back after each test
afterEach(() => {
	restoreConnectionPool()
})

// one comment row as the thread's read selects it: the comment, its author's name and avatar, and its cursor time
const NOTE_COMMENT_ROW = [
	"c1",
	"hello",
	"2026-08-30T10:00:00.000Z",
	"user-2",
	"vienna",
	"generated",
	null,
	"2026-08-30T10:00:00.000000Z",
]

// a comment on a long thread: its id, its time to the microsecond, and whether the reader reported or blocked it
type ThreadComment = { id: string; at: string; isHidden: boolean }

// the time three comments share across a page boundary, comment c043's own
const THREAD_TIE_TIME = "2026-08-30T10:00:43.000000Z"

// a hundred and thirty comments, three of them at one microsecond, and every thirteenth hidden from the reader
const THREAD_COMMENTS: ThreadComment[] = Array.from({ length: 130 }, (_, i) => ({
	id: `c${String(i).padStart(3, "0")}`,
	at: `2026-08-30T10:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000000Z`,
	isHidden: i % 13 === 0,
})).map((threadComment, i) => (i === 44 || i === 45 ? { ...threadComment, at: THREAD_TIE_TIME } : threadComment))

// order two comments by time, then by id, as the thread's row comparison does
function compareThreadComments(
	first: Pick<ThreadComment, "at" | "id">,
	second: Pick<ThreadComment, "at" | "id">,
): number {
	return first.at === second.at ? first.id.localeCompare(second.id) : first.at.localeCompare(second.at)
}

// the reader's thread oldest first
const VISIBLE_THREAD_COMMENT_IDS = THREAD_COMMENTS.filter((threadComment) => !threadComment.isHidden)
	.toSorted(compareThreadComments)
	.map((threadComment) => threadComment.id)

/**
 * Returns the rows the thread read returns from the long thread: the comments the read's filters leave, newest first,
 * before its cursor, up to its limit.
 */
function toThreadCommentRows(sentQuery: SentQuery): unknown[][] {
	// the hidden comments go only if the read's own filters take them out
	const { text, values } = sentQuery
	const shownComments = text.includes('"reports"')
		? THREAD_COMMENTS.filter((threadComment) => !threadComment.isHidden)
		: THREAD_COMMENTS

	// the comments before the cursor's comment, newest first, up to the limit
	const cursorTimeIndex = values.findIndex(
		(boundValue) => typeof boundValue === "string" && /\.\d{6}Z$/.test(boundValue),
	)
	const cursorComment =
		cursorTimeIndex < 0 ? null : { at: String(values[cursorTimeIndex]), id: String(values[cursorTimeIndex + 1]) }
	const threadPageLimit = Number(values[Number(/ limit \$(\d+)/.exec(text)?.[1]) - 1])

	// in the thread read's columns
	return shownComments
		.filter((threadComment) => !cursorComment || compareThreadComments(threadComment, cursorComment) < 0)
		.toSorted((first, second) => compareThreadComments(second, first))
		.slice(0, threadPageLimit)
		.map(({ id, at }) => [id, "a thought", at.replace(/\d{3}Z$/, "Z"), "user-2", "vienna", "generated", null, at])
}

// the long thread's read, beside the note's own reads
function stubLongThread(): SentQuery[] {
	return stubConnectionPool((sentQuery) =>
		toNoteQueryRows(sentQuery, (otherQuery) =>
			otherQuery.text.includes('from "note_comments"') ? toThreadCommentRows(otherQuery) : [],
		),
	)
}

// the thread lists each comment with its author and whether the user may delete it
test("the thread lists comments with their authors", async () => {
	stubConnectionPool((sentQuery) =>
		toNoteQueryRows(sentQuery, (otherQuery) =>
			otherQuery.text.includes('from "note_comments"') ? [NOTE_COMMENT_ROW] : [],
		),
	)
	const response = await toSignedInApp(noteCommentsRoute, "user-1").request(`/notes/${TEST_NOTE_ID}/comments`)
	expect(response.status).toBe(200)
	expect(await response.json()).toEqual({
		comments: [
			{
				id: "c1",
				body: "hello",
				createdAt: "2026-08-30T10:00:00.000Z",
				author: { userId: "user-2", username: "vienna", avatarSource: "generated", avatarVersion: null },
				canDelete: false,
			},
		],
		nextCursor: null,
	})
})

// each page holds at most the page size, oldest first, and the cursors walk back to the first comment
test("the thread's pages reach every visible comment once, in order", async () => {
	// the newest page first, and each older page above the pages read before it
	const sentQueries = stubLongThread()
	const signedInApp = toSignedInApp(noteCommentsRoute, "user-1")
	const noteCommentIds: string[] = []
	let nextCursor: string | null = null

	// read each page with the cursor of the one before it
	do {
		const cursorQuery: string = nextCursor ? `?cursor=${nextCursor}` : ""
		const threadPageResponse = await signedInApp.request(`/notes/${TEST_NOTE_ID}/comments${cursorQuery}`)
		const noteCommentPage = (await threadPageResponse.json()) as {
			comments: { id: string }[]
			nextCursor: string | null
		}
		expect(noteCommentPage.comments.length).toBeLessThanOrEqual(50)

		// keep the page above the newer ones, and take its cursor
		noteCommentIds.unshift(...noteCommentPage.comments.map((noteComment) => noteComment.id))
		nextCursor = noteCommentPage.nextCursor
	} while (nextCursor)
	expect(noteCommentIds).toEqual(VISIBLE_THREAD_COMMENT_IDS)

	// every read leaves out the hidden comments before its limit of one past the page
	const threadQueries = sentQueries.filter((sentQuery) => sentQuery.text.includes('from "note_comments"'))
	expect(threadQueries.every((sentQuery) => /"reports".* limit \$\d+$/s.test(sentQuery.text))).toBe(true)
	expect(threadQueries.every((sentQuery) => sentQuery.values.at(-1) === 51)).toBe(true)
})

// a read of a long thread reads one full page
test("a thread read reads at most one full page", async () => {
	const sentQueries = stubLongThread()
	const threadPageResponse = await toSignedInApp(noteCommentsRoute, "user-1").request(`/notes/${TEST_NOTE_ID}/comments`)
	expect(((await threadPageResponse.json()) as { comments: unknown[] }).comments).toHaveLength(50)

	// the read asked for one past the page
	const threadQueries = sentQueries.filter((sentQuery) => sentQuery.text.includes('from "note_comments"'))
	expect(threadQueries.map((sentQuery) => sentQuery.values.at(-1))).toEqual([51])
})

// a cursor the thread did not return and one at a year Postgres has no date for are a 400 before any query
test("a malformed cursor is a 400 before any query", async () => {
	const sentQueries = stubConnectionPool()
	const signedInApp = toSignedInApp(noteCommentsRoute, "user-1")
	const yearZeroCursor = Buffer.from(JSON.stringify({ at: "0000-01-01T00:00:00.000000Z", id: "comment-1" })).toString(
		"base64url",
	)

	// each request is rejected before the note is read
	const cursorResponse = await signedInApp.request(`/notes/${TEST_NOTE_ID}/comments?cursor=not-a-cursor`)
	const yearZeroResponse = await signedInApp.request(`/notes/${TEST_NOTE_ID}/comments?cursor=${yearZeroCursor}`)
	expect([cursorResponse.status, yearZeroResponse.status]).toEqual([400, 400])
	expect(sentQueries).toHaveLength(0)
})

// a member's post writes the trimmed text on the note and returns the comment as the thread shows it, with the
// session user as its author and no read back
test("a team member posts a comment", async () => {
	const sentQueries = stubConnectionPool((sentQuery) =>
		toNoteQueryRows(sentQuery, (otherQuery) =>
			otherQuery.text.startsWith("insert") ? [["c9", "a thought", "2026-08-30T12:00:00.000Z", "user-1"]] : [],
		),
	)
	const response = await toSignedInApp(noteCommentsRoute, "user-1").request(
		`/notes/${TEST_NOTE_ID}/comments`,
		toJsonRequest({ body: "  a thought  " }),
	)
	expect(response.status).toBe(200)
	expect(await response.json()).toMatchObject({
		id: "c9",
		body: "a thought",
		canDelete: true,
		author: { userId: "user-1", username: "user-1", avatarSource: null, avatarVersion: null },
	})

	// the insert names the note and the author, with the body trimmed, and nothing reads the comment back
	const insertQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith("insert"))
	expect(insertQuery?.values).toEqual(expect.arrayContaining([TEST_NOTE_ID, "user-1", "a thought"]))
	expect(sentQueries.filter((sentQuery) => sentQuery.text.includes('from "note_comments"'))).toHaveLength(0)
})

// a delete names the comment, the note, and the author, so another user's comment stays
test("only the author deletes a comment", async () => {
	// the delete returns a row for the author and none for anybody else
	const toDeleteRows = (authorUserId: string) => (sentQuery: SentQuery) =>
		toNoteQueryRows(sentQuery, (otherQuery) =>
			otherQuery.text.startsWith("delete") && otherQuery.values.includes(authorUserId) ? [["c1"]] : [],
		)
	stubConnectionPool(toDeleteRows("user-2"))
	const otherResponse = await toSignedInApp(noteCommentsRoute, "user-1").request(`/notes/${TEST_NOTE_ID}/comments/c1`, {
		method: "DELETE",
	})
	expect(otherResponse.status).toBe(404)

	// the author's own delete goes through
	restoreConnectionPool()
	const sentQueries = stubConnectionPool(toDeleteRows("user-1"))
	const authorResponse = await toSignedInApp(noteCommentsRoute, "user-1").request(
		`/notes/${TEST_NOTE_ID}/comments/c1`,
		{ method: "DELETE" },
	)
	expect(authorResponse.status).toBe(200)
	const deleteQuery = sentQueries.find((sentQuery) => sentQuery.text.startsWith("delete"))
	expect(deleteQuery?.values).toEqual(expect.arrayContaining(["c1", TEST_NOTE_ID, "user-1"]))
})

// a signed-in user outside the team may not post on its note, and nothing is inserted
test("a non-member's post is a 404 with no insert", async () => {
	const sentQueries = stubConnectionPool((sentQuery) => toNoteQueryRows(sentQuery, () => [], { team_members: [] }))
	const response = await toSignedInApp(noteCommentsRoute, "user-1").request(
		`/notes/${TEST_NOTE_ID}/comments`,
		toJsonRequest({ body: "a thought" }),
	)
	expect(response.status).toBe(404)
	expect(sentQueries.some((sentQuery) => sentQuery.text.startsWith("insert"))).toBe(false)
})

// a visitor reads a public note's thread on a public team, with nothing of their own to delete
test("a visitor reads a public note's thread", async () => {
	stubConnectionPool((sentQuery) =>
		toNoteQueryRows(
			sentQuery,
			(otherQuery) => (otherQuery.text.includes('from "note_comments"') ? [NOTE_COMMENT_ROW] : []),
			{
				notes: [TEST_PUBLIC_NOTE_ROW],
				teams: [TEST_PUBLIC_TEAM_ROW],
				team_members: [],
			},
		),
	)
	const visitorApp = new Hono<AppEnv>().route("/", noteCommentsRoute)
	const response = await visitorApp.request(`/notes/${TEST_NOTE_ID}/comments`)
	expect(response.status).toBe(200)
	expect((await response.json()).comments.map((comment: { canDelete: boolean }) => comment.canDelete)).toEqual([false])
})

// a thread of two comments in an in-memory database, the first by user-2, whom user-1 blocked
function toBlockedAuthorThreadDatabase(): Database {
	// the tables the thread read touches
	const threadDatabase = new Database(":memory:")
	threadDatabase.exec(`
		create table note_comments (id text, note_id text, body text, created_at text, author_user_id text);
		create table users (id text, username text, avatar_source text, avatar_key text);
		create table reports (id text, reporter_user_id text, subject_kind text, subject_id text, withdrawn_at text,
			resolved_at text, resolution text);
		create table user_blocks (blocker_user_id text, blocked_user_id text);
	`)

	// the two comments, their authors, and user-1's block of user-2
	threadDatabase.exec(`
		insert into note_comments values ('c1', 'n1', 'hello', '2026-08-30T10:00:00.000000Z', 'user-2');
		insert into note_comments values ('c2', 'n1', 'hi', '2026-08-30T10:01:00.000000Z', 'user-3');
		insert into users values ('user-2', 'vienna', 'generated', null), ('user-3', 'maya', 'generated', null);
		insert into user_blocks values ('user-1', 'user-2');
	`)
	return threadDatabase
}

// the blocker's thread leaves out the blocked author's comment, and the author's own thread still holds it
test("a blocked author's comment is left out of the blocker's thread and stays in the author's own", async () => {
	// the thread read runs on the database, with the Postgres time format and cast left out
	const threadDatabase = toBlockedAuthorThreadDatabase()
	stubConnectionPool((sentQuery) =>
		toNoteQueryRows(sentQuery, (otherQuery) => {
			if (!otherQuery.text.includes('from "note_comments"')) {
				return []
			}

			// the thread read with the cursor time read as stored
			const sqliteText = otherQuery.text
				.replace(/to_char\(("note_comments"\."created_at") at time zone 'UTC', '[^']*'\)/, "$1")
				.replaceAll("::text", "")
			return toSqliteRows(threadDatabase, { ...otherQuery, text: sqliteText })
		}),
	)

	// the thread's comment ids as a reader reads them
	const toThreadCommentIds = async (userId: string): Promise<string[]> => {
		const threadResponse = await toSignedInApp(noteCommentsRoute, userId).request(`/notes/${TEST_NOTE_ID}/comments`)
		return ((await threadResponse.json()) as { comments: { id: string }[] }).comments.map(({ id }) => id)
	}
	expect(await toThreadCommentIds("user-1")).toEqual(["c2"])
	expect(await toThreadCommentIds("user-2")).toEqual(["c1", "c2"])
})

// a body outside the payload is a 400 before the note is read
test("a bad comment body is a 400 before any query", async () => {
	const sentQueries = stubConnectionPool()
	const signedInApp = toSignedInApp(noteCommentsRoute, "user-1")
	const emptyResponse = await signedInApp.request(`/notes/${TEST_NOTE_ID}/comments`, toJsonRequest({ body: "   " }))
	const longResponse = await signedInApp.request(
		`/notes/${TEST_NOTE_ID}/comments`,
		toJsonRequest({ body: "x".repeat(2001) }),
	)
	const unparsedResponse = await signedInApp.request(`/notes/${TEST_NOTE_ID}/comments`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: "not json",
	})
	expect([emptyResponse.status, longResponse.status, unparsedResponse.status]).toEqual([400, 400, 400])
	expect(sentQueries).toHaveLength(0)
})
