// the teams page read: the user's teams, the team invites waiting for an answer, and the team invites sent

import { toAvatarKeyVersion } from "@carlnotes/contracts/avatars"
import { toShownPageIndex } from "@carlnotes/contracts/cardPages"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { SENT_TEAM_INVITES_PAGE_SIZE, type TeamsPageResponse } from "@carlnotes/contracts/teams"
import { type DbHandle, db } from "@carlnotes/db"
import { toNotUserBlockedAuthorFilter } from "@carlnotes/db/contentFilters"
import { invites } from "@carlnotes/db/schema/invites"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { toProfileIdentity } from "../avatars"
import { toMillisecondSortColumn, toNameSortColumn } from "../tableSorts"
import { verifiedEmailQuery } from "../topic/permissions"
import { loadTeamSummaries, senders, toCountsByTeamId, toSpendByTeamId } from "./helpers"

/**
 * The teams page sections: the user's teams, the team invites waiting for an answer, and the team invites sent.
 */
export async function loadTeamsPage(userId: string, shouldDeferSentTeamInvites = false): Promise<TeamsPageResponse> {
	// the team ids that the user is a member of
	const userTeamSummaries = await loadTeamSummaries(userId)
	const userTeamIds = new Set(userTeamSummaries.map((teamSummary) => teamSummary.teamId))

	// the team invites waiting for an answer
	const inviteRows = await db
		.select({
			inviteId: invites.id,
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
		.where(
			// pending means unanswered: no spent use, no decline, no revocation, no passed expiry.
			// an address matches only once the account verified it
			and(
				or(eq(invites.invitedUserId, userId), inArray(invites.email, verifiedEmailQuery(userId))),
				eq(invites.usedCount, 0),
				isNull(invites.declinedAt),
				or(isNull(invites.expiresAt), gt(invites.expiresAt, new Date())),
				// an invitation from a person the user has blocked is not shown
				toNotUserBlockedAuthorFilter(userId, invites.invitedByUserId),
			),
		)
		.orderBy(desc(invites.invitedAt))

	// a team the user already belongs to does not show an invite
	const receivedInviteRows = inviteRows.filter((inviteRow) => !userTeamIds.has(inviteRow.teamId))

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

	// the user sent team invitations showing whether each invitee joined
	const [[total], sentInvites] = await Promise.all([
		db
			.select({ value: count() })
			.from(invites)
			.innerJoin(teams, eq(teams.id, invites.teamId))
			.where(sentTeamInviteFilter(userId)),
		shouldDeferSentTeamInvites ? [] : loadSentTeamInvites(userId),
	])
	return { teams: userTeamSummaries, receivedInvites, sentInvites, sentInviteCount: total?.value ?? 0 }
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
				const lastPage = Math.ceil((total?.value ?? 0) / (table.pageSize ?? SENT_TEAM_INVITES_PAGE_SIZE)) - 1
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
	const size = table.pageSize ?? SENT_TEAM_INVITES_PAGE_SIZE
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
	const size = table.pageSize ?? SENT_TEAM_INVITES_PAGE_SIZE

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
