// the sent team invites sorted by target or invitee: each page is read by limit and offset in the name order, past the
// end it is the last page, and the counts come from one aggregate
import { afterEach, expect, test } from "bun:test"
import { type SortValue, toSortedRows } from "@carlnotes/contracts/pagination"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { loadSentTeamInvites } from "./teamsPage"

afterEach(() => {
	restoreConnectionPool()
})

// a sent invitation as the stub stores it: its team, the invitee's name, the sent time, and the join time
type SentTeamInviteRow = {
	id: string
	teamName: string
	invitee: string | null
	invitedAt: string
	joinedAt: string | null
}

// 23 sent invitations with mixed-case team names and invitees, email-only and unnamed invitees, and joined members
const TEAM_NAMES = ["Roasters", "bean team", "Ærø Brew", "zebra", "Bean Team 2", "_lab"]
const INVITEES = ["alice", "Bob", "amy@example.com", null, "ALICE2", "zed@Example.com", "carol"]
const SENT_TEAM_INVITE_ROWS: SentTeamInviteRow[] = Array.from({ length: 23 }, (_, i) => ({
	id: `invite-${String(i).padStart(2, "0")}`,
	teamName: TEAM_NAMES[i % TEAM_NAMES.length] ?? "",
	invitee: INVITEES[i % INVITEES.length] ?? null,
	invitedAt: new Date(Date.UTC(2026, 0, 1 + (i % 4))).toISOString(),
	joinedAt: i % 3 === 0 ? new Date(Date.UTC(2026, 1, 1)).toISOString() : null,
}))

test("every target and invitee page, in both directions, reads one page of ids in the name order with the counts", async () => {
	// the database, which answers each read and records how many rows each key read returned
	const keyReadRowCounts: number[] = []
	const sentQueries = stubConnectionPool((sentQuery) => {
		const sentQueryRows = toQueryRows(sentQuery)
		if (!sentQuery.text.includes(" over ()")) {
			keyReadRowCounts.push(sentQueryRows.length)
		}
		return sentQueryRows
	})

	// read every page of both sorts in both directions, and one page past the end
	const pageSize = 5
	for (const sortKey of ["target", "invitee"] as const) {
		for (const isDescending of [false, true]) {
			// the order that the shared table sort gives
			const sortedIds = toSortedRows({
				rows: toNewestFirst(SENT_TEAM_INVITE_ROWS),
				valueOfRow: (sentTeamInviteRow): SortValue =>
					sortKey === "target" ? sentTeamInviteRow.teamName : sentTeamInviteRow.invitee,
				isDescending,
			}).map((sentTeamInviteRow) => sentTeamInviteRow.id)

			// each page holds its slice of that order, and the page past the end holds the last slice
			const lastPage = Math.ceil(SENT_TEAM_INVITE_ROWS.length / pageSize) - 1
			for (let pageIndex = 0; pageIndex <= lastPage + 1; pageIndex++) {
				const sentInvites = await loadSentTeamInvites("user-1", pageIndex, {
					sortKey,
					descending: isDescending ? "1" : undefined,
					pageSize,
				})
				const pageStartOffset = Math.min(pageIndex, lastPage) * pageSize
				expect(sentInvites.map((sentInvite) => sentInvite.inviteId)).toEqual(
					sortedIds.slice(pageStartOffset, pageStartOffset + pageSize),
				)
				expect(sentInvites[0]?.rowCount).toBe(23)
				expect(sentInvites[0]?.acceptedCount).toBe(8)
			}
		}
	}

	// the id read orders in SQL by limit and offset, and no key read returns more than a page
	const idRead = sentQueries.find((sentQuery) =>
		sentQuery.text.includes('"sort_value" collate "und-x-icu") desc nulls last'),
	)
	expect(idRead?.text).toContain('"sent_team_invites"."invited_at" desc, "sent_team_invites"."id" asc limit $3')
	expect(Math.max(...keyReadRowCounts)).toBeLessThanOrEqual(pageSize)
})

test("a user with no sent invitations reads no ids and no invitations", async () => {
	// the database holds no sent invitation
	stubConnectionPool((sentQuery) => (sentQuery.text.startsWith("select count(*)") ? [[0, 0]] : []))

	// the page is empty
	expect(await loadSentTeamInvites("user-1", 3, { sortKey: "invitee", pageSize: 5 })).toEqual([])
})

// the rows that the stubbed database returns for one of the sent invites reads
function toQueryRows(sentQuery: SentQuery): unknown[][] {
	// the aggregate returns the invitation and joined counts
	if (sentQuery.text.startsWith("select count(*)")) {
		return [
			[
				SENT_TEAM_INVITE_ROWS.length,
				SENT_TEAM_INVITE_ROWS.filter((sentTeamInviteRow) => sentTeamInviteRow.joinedAt).length,
			],
		]
	}

	// the id read returns its page of the name order
	if (sentQuery.text.includes('as "sort_value"')) {
		const isTarget = sentQuery.text.includes('"teams"."name" as "sort_value"')
		const sortedRows = toSortedRows({
			rows: toNewestFirst(SENT_TEAM_INVITE_ROWS),
			valueOfRow: (sentTeamInviteRow): SortValue => (isTarget ? sentTeamInviteRow.teamName : sentTeamInviteRow.invitee),
			isDescending: sentQuery.text.includes("desc nulls last"),
		})
		const [idPageLimit = 0, idPageOffset = 0] = sentQuery.text.includes(" offset ")
			? sentQuery.values.slice(-2).map(Number)
			: [Number(sentQuery.values.at(-1))]
		return sortedRows.slice(idPageOffset, idPageOffset + idPageLimit).map((sentTeamInviteRow) => [sentTeamInviteRow.id])
	}

	// the page read returns the named invitations in the order of its select
	if (sentQuery.text.includes(" over ()")) {
		const inviteIds = new Set(sentQuery.values.filter((boundValue) => typeof boundValue === "string"))
		return toNewestFirst(SENT_TEAM_INVITE_ROWS)
			.filter((sentTeamInviteRow) => inviteIds.has(sentTeamInviteRow.id))
			.map((sentTeamInviteRow) => [
				sentTeamInviteRow.id,
				"team-1",
				sentTeamInviteRow.teamName,
				null,
				null,
				sentTeamInviteRow.invitedAt,
				null,
				null,
				null,
				null,
				sentTeamInviteRow.joinedAt,
				0,
				0,
			])
	}

	// any other read returns every sent invitation with the name it selects
	const isTargetRead = sentQuery.text.startsWith('select "invites"."id", "teams"."name"')
	return toNewestFirst(SENT_TEAM_INVITE_ROWS).map((sentTeamInviteRow) => [
		sentTeamInviteRow.id,
		isTargetRead ? sentTeamInviteRow.teamName : sentTeamInviteRow.invitee,
		sentTeamInviteRow.joinedAt,
	])
}

// the sent invitations newest first, then by id, as the database returns them
function toNewestFirst(sentTeamInviteRows: SentTeamInviteRow[]): SentTeamInviteRow[] {
	return [...sentTeamInviteRows].sort(
		(first, second) => second.invitedAt.localeCompare(first.invitedAt) || first.id.localeCompare(second.id),
	)
}
