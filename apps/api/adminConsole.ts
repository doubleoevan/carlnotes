// the admin console data: the users table with status and cost, the teams table, the platform totals with a
// contribution figure, and the expandable rows behind a user or a team

import type { OwnerTopic } from "@carlnotes/contracts/activity"
import type { AdminTeamRow, AdminTotals, AdminUserRow } from "@carlnotes/contracts/admin"
import { toAvatarKeyVersion, toAvatarVersion } from "@carlnotes/contracts/avatars"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import type { TeamPageResponse, TeamSummary } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { toSpendByUserQuery } from "@carlnotes/db/recordedSpend"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { readLiteLLMSpends } from "@carlnotes/models/litellmProxy"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { and, eq, inArray } from "drizzle-orm"
import { loadOwnedTopics } from "./activityTopics"
import { isAdminRole, userBudgetCents } from "./authorization"
import { withAvatarVersion } from "./avatars"
import { readWebBillingTotalRevenueCents } from "./billing"
import { toRowsInOrder } from "./tableSorts"
import { loadTeamSummaries, toCountsByTeamId, toSpendByTeamId } from "./team/helpers"
import { startOfUtcMonth } from "./topic/quotas"
import { toStorageByUserQuery, toTeamCountsByUserQuery, toTopicCountsByUserQuery } from "./userAndTeamTotals"

// Concurrent console reads share a single proxy request limit and share one request for identical pages.
const limitSpendReads = createConcurrencyLimiter(8)
const pendingSpendPages = new Map<string, Promise<Map<string, number> | null>>()
function readSpendPage(rows: { litellmVirtualKey: string | null }[]): Promise<Map<string, number> | null> {
	// a page with no key has no spend to read
	const keys = rows.flatMap((row) => row.litellmVirtualKey ?? [])
	if (!keys.length) {
		return Promise.resolve(null)
	}

	// join a read of the same page already in progress
	const page = JSON.stringify(keys)
	const pending = pendingSpendPages.get(page)
	if (pending) {
		return pending
	}

	// start a page read under the shared limit, and keep it in the map until it settles
	const read = limitSpendReads(() => readLiteLLMSpends(keys)).finally(() => pendingSpendPages.delete(page))
	pendingSpendPages.set(page, read)
	return read
}

/**
 * A user's owned topics as their own Activity page would show them for the subtable in an admin's users table
 */
export async function loadAdminUserTopics({
	userId,
	adminUserId,
}: {
	userId: string
	adminUserId: string
}): Promise<OwnerTopic[] | null> {
	// the loader keys off the user, so an admin reads exactly what that user reads, with no second query to drift
	const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId))
	if (!user) {
		return null
	}
	return loadOwnedTopics({ userId: user.id, signedInUserId: adminUserId })
}

/**
 * One row per user given for the admin table, in the order given: status, topic and team counts, attributed storage,
 * and month-to-date variable cost against their budget.
 */
export async function loadAdminUserRows(userIds: string[]): Promise<AdminUserRow[]> {
	if (!userIds.length) {
		return []
	}

	// the base user rows
	const userRows = await db
		.select({
			// identity and status
			id: users.id,
			email: users.email,
			username: users.username,
			avatarSource: users.avatarSource,
			avatarKey: users.avatarKey,
			role: users.role,
			adminBlockedAt: users.adminBlockedAt,
			plan: users.plan,
			// the override, signup and last-login times, and the key that bills topic scans
			budgetOverrideCents: users.budgetOverrideCents,
			createdAt: users.createdAt,
			lastLoginAt: users.lastLoginAt,
			litellmVirtualKey: users.litellmVirtualKey,
		})
		.from(users)
		.where(inArray(users.id, userIds))

	// the per-user topic and team counts, the attributed storage, and the month's recorded spend
	const topicCounts = toTopicCountsByUserQuery()
	const teamCounts = toTeamCountsByUserQuery()
	const [topicCountRows, teamCountRows, storageByUser, recordedSpendRows] = await Promise.all([
		db.select().from(topicCounts).where(inArray(topicCounts.userId, userIds)),
		db.select().from(teamCounts).where(inArray(teamCounts.userId, userIds)),
		loadAttributedStorage(userIds),
		db.select().from(toSpendByUserQuery(startOfUtcMonth(new Date()), userIds)),
	])

	// read the live proxy spend of these users in one request. a failed read leaves their cost unknown
	const spends = await readSpendPage(userRows)
	const topicCountByUser = new Map(
		topicCountRows.map((topicCountRow) => [topicCountRow.userId, topicCountRow.topicCount]),
	)
	const teamCountByUser = new Map(teamCountRows.map((teamCountRow) => [teamCountRow.userId, teamCountRow.teamCount]))
	const recordedSpendByUser = new Map(recordedSpendRows.map((spendRow) => [spendRow.userId, spendRow]))

	// assemble each row, converting the observed dollar spend to cents and resolving the budget
	const adminUserRows = userRows.map((user) => {
		const spendDollars = spends?.get(user.litellmVirtualKey ?? "") ?? null
		const recordedSpend = recordedSpendByUser.get(user.id)
		return {
			// identity and status
			id: user.id,
			email: user.email,
			username: user.username,
			avatarSource: user.avatarSource,
			avatarVersion: toAvatarVersion(user),
			role: user.role,
			isAdminBlocked: user.adminBlockedAt !== null,
			plan: user.plan,
			createdAt: user.createdAt.toISOString(),
			lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
			topicCount: topicCountByUser.get(user.id) ?? 0,
			teamCount: teamCountByUser.get(user.id) ?? 0,
			// the attributed storage, observed monthly cost, the app's own split totals, and budget
			attributedBytes: storageByUser.get(user.id) ?? 0,
			monthVariableCostCents: spendDollars === null ? null : toCentsFromDollars(spendDollars),
			scanSpendCents: Number(recordedSpend?.scanCents ?? 0),
			chatSpendCents: Number(recordedSpend?.chatCents ?? 0),
			inspectionSpendCents: Number(recordedSpend?.inspectionCents ?? 0),
			budgetOverrideCents: user.budgetOverrideCents,
			budgetCents: userBudgetCents({
				isAdmin: isAdminRole(user.role),
				plan: user.plan,
				budgetOverrideCents: user.budgetOverrideCents,
			}),
		}
	})
	return toRowsInOrder(adminUserRows, userIds, (row) => row.id)
}

/**
 * One team's active members in the team page's members table shape, for the admin console's expandable row.
 */
export async function loadAdminTeamMembers(teamId: string): Promise<TeamPageResponse["members"] | null> {
	const [team] = await db.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId))
	if (!team) {
		return null
	}

	// the same columns the team page's members table reads, so the same table renders them
	const teamMemberRows = await db
		.select({
			userId: users.id,
			username: users.username,
			avatarSource: users.avatarSource,
			avatarKey: users.avatarKey,
			role: teamMembers.role,
			isMemberVisible: teamMembers.isMemberVisible,
			isActive: teamMembers.isActive,
		})
		.from(teamMembers)
		.innerJoin(users, eq(users.id, teamMembers.userId))
		.where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.isActive, true)))
	return teamMemberRows.map(withAvatarVersion)
}

/**
 * The teams a user actively belongs to, in the teams table shape, for the admin console's expandable row.
 */
export async function loadAdminUserTeams(userId: string): Promise<TeamSummary[] | null> {
	const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId))
	return user ? loadTeamSummaries(userId) : null
}

/**
 * One row per team given for the admin table, in the order given: the team's status, its member and topic counts, and
 * month-to-date spend across its topics. Teams are never billed: each cost here was already billed to its topic's owner
 * or chatting member.
 */
export async function loadAdminTeamRows(teamIds: string[]): Promise<AdminTeamRow[]> {
	if (!teamIds.length) {
		return []
	}

	// the base team rows
	const teamRows = await db
		.select({
			teamId: teams.id,
			name: teams.name,
			isPublic: teams.isPublic,
			createdAt: teams.createdAt,
			avatarKey: teams.avatarKey,
		})
		.from(teams)
		.where(inArray(teams.id, teamIds))

	// the member and topic counts and the spend of this page's teams
	const [countsByTeam, spendByTeam] = await Promise.all([toCountsByTeamId(teamIds), toSpendByTeamId(teamIds)])

	// return the rows of the teams table
	const adminTeamRows = teamRows.map((team) => {
		return {
			teamId: team.teamId,
			name: team.name,
			isPublic: team.isPublic,
			createdAt: team.createdAt.toISOString(),
			avatarVersion: toAvatarKeyVersion(team.avatarKey),
			memberCount: countsByTeam.get(team.teamId)?.memberCount ?? 0,
			topicCount: countsByTeam.get(team.teamId)?.topicCount ?? 0,
			scanSpendCents: spendByTeam.get(team.teamId)?.scanCents ?? 0,
			chatSpendCents: spendByTeam.get(team.teamId)?.chatCents ?? 0,
		}
	})
	return toRowsInOrder(adminTeamRows, teamIds, (row) => row.teamId)
}

/**
 * The totals summary from the already-loaded user rows, plus net web revenue and the derived contribution.
 */
export async function loadAdminTotals({
	attributedBytes,
	monthVariableCostCents,
}: Pick<AdminTotals, "attributedBytes" | "monthVariableCostCents">): Promise<AdminTotals> {
	// pull the web billing provider's netted revenue for the month and derive the contribution, minus an optional flat fixed-cost constant
	const netRevenueCents = await readWebBillingTotalRevenueCents(
		Math.floor(startOfUtcMonth(new Date()).getTime() / 1000),
	)
	const fixedMonthlyCostCents = toPositiveInteger(Bun.env.FIXED_MONTHLY_COST_CENTS, 0)

	return {
		attributedBytes,
		monthVariableCostCents,
		netRevenueCents,
		contributionCents: computeContributionCents(netRevenueCents, monthVariableCostCents, fixedMonthlyCostCents),
	}
}

/**
 * Contribution in cents: net revenue minus tracked variable cost minus an optional fixed cost. Null if revenue is unavailable.
 */
export function computeContributionCents(
	netRevenueCents: number | null,
	trackedVariableCostCents: number,
	fixedCostCents: number,
): number | null {
	// with no revenue figure, there is nothing to net against, so contribution is unavailable
	if (netRevenueCents === null) {
		return null
	}
	return netRevenueCents - trackedVariableCostCents - fixedCostCents
}

// attributed storage in bytes of each user given: distinct Resource content and embeddings, and attachments
async function loadAttributedStorage(userIds: string[]): Promise<Map<string, number>> {
	const storageRows = await db.select().from(toStorageByUserQuery(userIds))
	return new Map(storageRows.map((storageRow) => [storageRow.userId, storageRow.attributedBytes]))
}
