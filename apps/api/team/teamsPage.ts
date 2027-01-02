// the teams page read: the user's teams, the team invites waiting for an answer, and the team invites sent

import { ACTIVITY_TABLE_PAGE_SIZE } from "@carlnotes/contracts/activity"
import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { collectReceivedTeamInvites, TEAM_INVITES_PAGE_SIZE, type TeamsPageResponse } from "@carlnotes/contracts/teams"
import { type DbHandle, db } from "@carlnotes/db"
import { toNotUserBlockedAuthorFilter } from "@carlnotes/db/contentFilters"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, notExists, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toProfileIdentity } from "../avatars"
import { parseJsonCursor, timedRowCursor, toCursorTimestamp, toJsonCursor, toTimedRowCursorFilter } from "../cursors"
import { toMillisecondSortColumn, toNameSortColumn } from "../tableSorts"
import { verifiedEmailQuery } from "../topic/permissions"
import { loadAllTeamSummaries, loadTeamSummaries, senders, toCountsByTeamId, toSpendByTeamId } from "./helpers"

/**
 * The teams page sections: the user's teams, the team invites waiting for an answer, and the team invites sent.
 */
export async function loadTeamsPage(
	userId: string,
	shouldDeferSentTeamInvites = false,
	cursor?: TeamInviteBoundary | null,
	beforeInvite?: TeamInviteBoundary | null,
): Promise<TeamsPageResponse> {
	// A continuation only needs one list.
	if (beforeInvite) {
		return { teams: [], sentInvites: [], ...(await readReceivedTeamInvites(userId, beforeInvite)) }
	}

	// Load the reader's Teams and exclude memberships from invitations in SQL.
	const memberships =
		cursor === undefined ? await loadAllTeamSummaries(userId) : await loadTeamSummaries(userId, cursor)
	if (cursor) {
		return { ...memberships, receivedInvites: [], sentInvites: [] }
	}

	// Older apps omit the paging parameter and still need every invitation.
	const [receivedInvitePage, sentInvitePage] = await Promise.all([
		readReceivedTeamInvites(userId, null),
		readSentInvites(userId, shouldDeferSentTeamInvites),
	])
	const firstTeamsPage = { ...memberships, ...receivedInvitePage, ...sentInvitePage }
	if (cursor !== undefined) {
		return firstTeamsPage
	}
	// Follow each server-issued boundary for an older app.
	return collectReceivedTeamInvites(firstTeamsPage, (nextInviteCursor) => {
		const inviteBoundary = parseJsonCursor(timedRowCursor, nextInviteCursor)
		if (!inviteBoundary) {
			throw new Error("Invalid received invite cursor")
		}
		return readReceivedTeamInvites(userId, inviteBoundary)
	})
}

async function readReceivedTeamInvites(userId: string, beforeInvite: TeamInviteBoundary | null) {
	// Use one eligibility filter for both the total and the invitation window.
	const pendingInviteFilter = receivedTeamInviteFilter(userId)
	const olderInviteFilter = toTimedRowCursorFilter({
		timedRowCursor: beforeInvite,
		timeColumn: invites.invitedAt,
		idColumn: invites.id,
		direction: "before",
	})
	const [[inviteCount], inviteRows] = await Promise.all([
		db.select({ value: count() }).from(invites).where(pendingInviteFilter),
		db
			.select({
				inviteId: invites.id,
				at: toCursorTimestamp(invites.invitedAt),
				teamId: teams.id,
				name: teams.name,
				isPublic: teams.isPublic,
				description: teams.description,
				avatarKey: teams.avatarKey,
				invitedAt: invites.invitedAt,
				// the sender's account, null if it has closed
				sender: {
					userId: senders.id,
					username: senders.username,
					avatarSource: senders.avatarSource,
					avatarKey: senders.avatarKey,
				},
			})
			.from(invites)
			.innerJoin(teams, eq(teams.id, invites.teamId))
			.leftJoin(senders, eq(senders.id, invites.invitedByUserId))
			.where(and(pendingInviteFilter, olderInviteFilter))
			.orderBy(desc(invites.invitedAt), desc(invites.id))
			.limit(TEAM_INVITES_PAGE_SIZE + 1),
	])

	// Keep the lookahead out of both enrichment queries.
	const receivedInviteRows = inviteRows.slice(0, TEAM_INVITES_PAGE_SIZE)
	const lastInvite = receivedInviteRows.at(-1)
	const receivedInvitesCursor =
		lastInvite && inviteRows.length > TEAM_INVITES_PAGE_SIZE
			? toJsonCursor({ id: lastInvite.inviteId, at: lastInvite.at })
			: null

	// each remaining invite includes the counts and spend its table row shows, read in one pass each
	const invitedTeamIds = receivedInviteRows.map((inviteRow) => inviteRow.teamId)
	const [countsByTeamId, spendByTeamId] = await Promise.all([
		toCountsByTeamId(invitedTeamIds),
		toSpendByTeamId(invitedTeamIds),
	])
	const receivedInvites = receivedInviteRows.map((inviteRow) => ({
		inviteId: inviteRow.inviteId,
		teamId: inviteRow.teamId,
		name: inviteRow.name,
		isPublic: inviteRow.isPublic,
		avatarVersion: toAvatarKeyVersion(inviteRow.avatarKey),
		description: inviteRow.description,
		memberCount: countsByTeamId.get(inviteRow.teamId)?.memberCount ?? 0,
		topicCount: countsByTeamId.get(inviteRow.teamId)?.topicCount ?? 0,
		scanSpendCents: spendByTeamId.get(inviteRow.teamId)?.scanCents ?? 0,
		chatSpendCents: spendByTeamId.get(inviteRow.teamId)?.chatCents ?? 0,
		sender: toProfileIdentity(inviteRow.sender),
		invitedAt: inviteRow.invitedAt.toISOString(),
	}))

	return { receivedInvites, receivedInvitesCursor, receivedInviteCount: inviteCount?.value ?? 0 }
}

// Exclude already joined Teams before the limit and the total.
function receivedTeamInviteFilter(userId: string): SQL | undefined {
	return and(
		isNotNull(invites.teamId),
		or(eq(invites.invitedUserId, userId), inArray(invites.email, verifiedEmailQuery(userId))),
		eq(invites.usedCount, 0),
		isNull(invites.declinedAt),
		or(isNull(invites.expiresAt), gt(invites.expiresAt, new Date())),
		toNotUserBlockedAuthorFilter(userId, invites.invitedByUserId),
		notExists(
			db
				.select({ id: teamMembers.teamId })
				.from(teamMembers)
				.where(
					and(eq(teamMembers.teamId, invites.teamId), eq(teamMembers.userId, userId), eq(teamMembers.isActive, true)),
				),
		),
	)
}

type TeamInviteBoundary = { at: string; id: string }
type SentInvites = Pick<TeamsPageResponse, "sentInvites" | "sentInviteCount">
type ActivityTeamInvites = SentInvites & {
	receivedInviteCount: number
	receivedInvites: (Pick<TeamsPageResponse["receivedInvites"][number], "teamId" | "name" | "inviteId" | "sender"> & {
		at: string
	})[]
}

/** Read only the names Activity displays, with a separate count across every page. */
export async function loadActivityTeamInvites(
	userId: string,
	beforeInvite: TeamInviteBoundary | null,
): Promise<ActivityTeamInvites> {
	// Share both the membership check and the expiry cutoff with the count.
	const pendingInviteFilter = receivedTeamInviteFilter(userId)
	const olderInviteFilter = toTimedRowCursorFilter({
		timedRowCursor: beforeInvite,
		timeColumn: invites.invitedAt,
		idColumn: invites.id,
		direction: "before",
	})
	const [[inviteCount], inviteRows, sentInvitePage] = await Promise.all([
		db.select({ value: count() }).from(invites).where(pendingInviteFilter),
		db
			.select({
				inviteId: invites.id,
				at: toCursorTimestamp(invites.invitedAt),
				teamId: teams.id,
				name: teams.name,
				sender: {
					userId: senders.id,
					username: senders.username,
					avatarSource: senders.avatarSource,
					avatarKey: senders.avatarKey,
				},
			})
			.from(invites)
			.innerJoin(teams, eq(teams.id, invites.teamId))
			.leftJoin(senders, eq(senders.id, invites.invitedByUserId))
			.where(and(pendingInviteFilter, olderInviteFilter))
			.orderBy(desc(invites.invitedAt), desc(invites.id))
			.limit(ACTIVITY_TABLE_PAGE_SIZE + 1),
		readSentInvites(userId, false),
	])

	// Keep one extra row so a full page can distinguish the end of the list.
	return {
		...sentInvitePage,
		receivedInviteCount: inviteCount?.value ?? 0,
		receivedInvites: inviteRows.map((row) => ({ ...row, sender: toProfileIdentity(row.sender) })),
	}
}

async function readSentInvites(userId: string, shouldDeferSentTeamInvites: boolean): Promise<SentInvites> {
	// the user sent team invitations showing whether each invitee joined
	const [[total], sentInvites] = await Promise.all([
		db
			.select({ value: count() })
			.from(invites)
			.innerJoin(teams, eq(teams.id, invites.teamId))
			.where(sentTeamInviteFilter(userId)),
		shouldDeferSentTeamInvites ? [] : loadSentTeamInvites(userId),
	])
	return { sentInvites, sentInviteCount: total?.value ?? 0 }
}

// the sent team invitations, matched by email or by account. declined rows stay stored but are hidden here
function sentTeamInviteFilter(userId: string): SQL | undefined {
	return and(
		eq(invites.invitedByUserId, userId),
		or(isNotNull(invites.email), isNotNull(invites.invitedUserId)),
		isNull(invites.declinedAt),
	)
}

export async function loadSentTeamInvites(
	userId: string,
	page = 0,
	table: TableQuery = {},
): Promise<TeamsPageResponse["sentInvites"]> {
	// A table sort and its joined cards must see one version of the invitations.
	// A bare page is the legacy iterator. It must return an empty array past the end.
	if (table.sortKey === "target" || table.sortKey === "invitee" || (page > 0 && (table.pageSize || table.sortKey))) {
		return db.transaction(
			async (transaction) => {
				if (table.sortKey === "target" || table.sortKey === "invitee") {
					const keys = await readSentTeamInviteKeys(transaction, userId, page, table)
					return readSentTeamInvites(transaction, userId, 0, table, keys)
				}
				// Only count again when a removal has emptied the requested page.
				const rows = await readSentTeamInvites(transaction, userId, page, table)
				if (rows.length) {
					return rows
				}
				// read the last page instead
				const [total] = await transaction
					.select({ value: count() })
					.from(invites)
					.innerJoin(teams, eq(teams.id, invites.teamId))
					.where(sentTeamInviteFilter(userId))
				const lastPage = Math.ceil((total?.value ?? 0) / (table.pageSize ?? TEAM_INVITES_PAGE_SIZE)) - 1
				return lastPage < 0 ? [] : readSentTeamInvites(transaction, userId, lastPage, table)
			},
			{ isolationLevel: "repeatable read", accessMode: "read only" },
		)
	}
	return readSentTeamInvites(db, userId, page, table)
}

// one page of sent invitation ids in the name order, the count of sent invitations, and the count whose invitee joined
type SentTeamInviteKeys = { ids: string[]; total: number; accepted: number }

// Read one page of sent invitation ids by the target or invitee name, with the invitation and joined counts.
async function readSentTeamInviteKeys(
	handle: DbHandle,
	userId: string,
	page: number,
	table: TableQuery,
): Promise<SentTeamInviteKeys> {
	// the sent invitations with the sorted name and the invitee's join time
	const usersByEmail = alias(users, "users_by_email")
	const invited = sql<string | null>`coalesce(${users.username},${usersByEmail.username},${invites.email})`
	const sentTeamInviteRows = handle
		.select({
			id: invites.id,
			invitedAt: invites.invitedAt,
			value: sql<string | null>`${table.sortKey === "target" ? teams.name : invited}`.as("sort_value"),
			joinedAt: teamMembers.createdAt,
		})
		.from(invites)
		.innerJoin(teams, eq(teams.id, invites.teamId))
		.leftJoin(users, eq(users.id, invites.invitedUserId))
		.leftJoin(usersByEmail, eq(usersByEmail.email, invites.email))
		.leftJoin(
			teamMembers,
			and(
				eq(teamMembers.teamId, teams.id),
				eq(teamMembers.userId, sql`coalesce(${users.id},${usersByEmail.id})`),
				eq(teamMembers.isActive, true),
			),
		)
		.where(sentTeamInviteFilter(userId))
		.as("sent_team_invites")

	// count the invitations and the joined invitees, and clamp the page to the last one
	const [sentTeamInviteCounts] = await handle
		.select({ total: count(), accepted: count(sentTeamInviteRows.joinedAt) })
		.from(sentTeamInviteRows)
	const sentTeamInviteTotal = sentTeamInviteCounts?.total ?? 0
	const size = table.pageSize ?? TEAM_INVITES_PAGE_SIZE
	const pageStartOffset = toShownPageIndex({ page, totalCount: sentTeamInviteTotal, pageSize: size }) * size

	// read the page's ids by the lowercased name in the root ICU collation, which ignores case like the shared table.
	// names that differ only by accent sort by accent before the sent time
	const sortValue = toNameSortColumn(sql`${sentTeamInviteRows.value}`)
	const pageInviteIdRows = await handle
		.select({ id: sentTeamInviteRows.id })
		.from(sentTeamInviteRows)
		.orderBy(
			table.descending ? sql`${sortValue} desc nulls last` : sql`${sortValue} asc nulls last`,
			desc(sentTeamInviteRows.invitedAt),
			asc(sentTeamInviteRows.id),
		)
		.limit(size)
		.offset(pageStartOffset)
	return {
		ids: pageInviteIdRows.map((pageInviteIdRow) => pageInviteIdRow.id),
		total: sentTeamInviteTotal,
		accepted: sentTeamInviteCounts?.accepted ?? 0,
	}
}

// Load the visible accounts only, keeping the id match ahead of the email fallback.
async function readSentTeamInvites(
	handle: DbHandle,
	userId: string,
	page: number,
	table: TableQuery,
	keys?: SentTeamInviteKeys,
): Promise<TeamsPageResponse["sentInvites"]> {
	// the invitee's account by id or by email, and the page size
	const usersByEmail = alias(users, "users_by_email")
	const inviteeId = sql<string | null>`coalesce(${users.id}, ${usersByEmail.id})`
	const size = table.pageSize ?? TEAM_INVITES_PAGE_SIZE

	// the requested column's order
	const sort = table.descending ? desc : asc
	const inviteOrder =
		table.sortKey === "accepted"
			? sort(sql`coalesce(${toMillisecondSortColumn(teamMembers.createdAt)}, '-infinity'::timestamptz)`)
			: table.sortKey === "invited" && !table.descending
				? asc(toMillisecondSortColumn(invites.invitedAt))
				: desc(invites.invitedAt)

	// one page of the sent invitations with their team, invitee, and join time
	const sentInviteRows = await handle
		.select({
			inviteId: invites.id,
			teamId: teams.id,
			name: teams.name,
			teamAvatarKey: teams.avatarKey,
			inviteeEmail: invites.email,
			invitedAt: invites.invitedAt,
			// the invitee's account fields, null until the invitation names or resolves to an account
			invitee: {
				userId: inviteeId,
				username: sql<string | null>`coalesce(${users.username}, ${usersByEmail.username})`,
				avatarSource: sql<string | null>`coalesce(${users.avatarSource}, ${usersByEmail.avatarSource})`,
				// the key of the account that the id names. a coalesce here could return the other account's key
				avatarKey: sql<
					string | null
				>`case when ${users.id} is not null then ${users.avatarKey} else ${usersByEmail.avatarKey} end`,
			},
			joinedAt: teamMembers.createdAt,
			...(table.pageSize || table.sortKey
				? {
						acceptedCount: sql<number>`count(${teamMembers.createdAt}) over ()`.mapWith(Number),
						rowCount: sql<number>`count(*) over ()`.mapWith(Number),
					}
				: {}),
		})
		.from(invites)
		.innerJoin(teams, eq(teams.id, invites.teamId))
		.leftJoin(users, eq(users.id, invites.invitedUserId))
		.leftJoin(usersByEmail, eq(usersByEmail.email, invites.email))
		.leftJoin(
			teamMembers,
			and(eq(teamMembers.teamId, teams.id), eq(teamMembers.userId, inviteeId), eq(teamMembers.isActive, true)),
		)
		.where(and(sentTeamInviteFilter(userId), keys ? inArray(invites.id, keys.ids) : undefined))
		.orderBy(inviteOrder, desc(invites.invitedAt), invites.id)
		.limit(size)
		.offset(page * size)

	// keep the order of the ids that the name sort read
	if (keys) {
		const order = new Map(keys.ids.map((id, index) => [id, index]))
		sentInviteRows.sort((a, b) => (order.get(a.inviteId) ?? 0) - (order.get(b.inviteId) ?? 0))
	}
	return sentInviteRows.map((inviteRow) => ({
		inviteId: inviteRow.inviteId,
		teamId: inviteRow.teamId,
		name: inviteRow.name,
		avatarVersion: toAvatarKeyVersion(inviteRow.teamAvatarKey),
		acceptedCount: keys?.accepted ?? inviteRow.acceptedCount,
		rowCount: keys?.total ?? inviteRow.rowCount,
		inviteeEmail: inviteRow.inviteeEmail,
		invitee: toProfileIdentity(inviteRow.invitee),
		invitedAt: inviteRow.invitedAt.toISOString(),
		joinedAt: inviteRow.joinedAt?.toISOString() ?? null,
	}))
}
