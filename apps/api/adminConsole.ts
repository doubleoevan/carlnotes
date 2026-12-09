// the admin console data: the users table with status and cost, the teams table, the platform totals with a
// contribution figure, and the expandable rows behind a user or a team

import type { OwnerTopic } from "@carlnotes/contracts/activity"
import type { AdminTeamRow, AdminTotals, AdminUserRow } from "@carlnotes/contracts/admin"
import { toAvatarKeyVersion, toAvatarVersion } from "@carlnotes/contracts/avatars"
import { toCentsFromDollars } from "@carlnotes/contracts/plans"
import type { TeamPageResponse, TeamSummary } from "@carlnotes/contracts/teams"
import { db } from "@carlnotes/db"
import { chatAttachments, chatTurns } from "@carlnotes/db/schema/chat"
import { inspections } from "@carlnotes/db/schema/inspections"
import { EMBED_DIMENSIONS, findings, resources, scans } from "@carlnotes/db/schema/scans"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { attachments, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import { readLiteLLMKeySpend, readLiteLLMSpends } from "@carlnotes/models/litellmProxy"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { toPositiveInteger } from "@carlnotes/server/envSettings"
import { and, count, eq, gt, gte, inArray, sql } from "drizzle-orm"
import { loadOwnedTopics } from "./activityTopics"
import { isAdminRole, userBudgetCents } from "./authorization"
import { withAvatarVersion } from "./avatars"
import { readWebBillingTotalRevenueCents } from "./billing"
import { loadTeamSummaries, toSpendByTeamId } from "./team/helpers"
import { startOfUtcMonth } from "./topic/quotas"

// Concurrent console reads share pending key lookups and a single proxy request limit.
const limitSpendReads = createConcurrencyLimiter(8)
const pendingSpendReads = new Map<string, Promise<number | null>>()
function readAdminSpend(key: string): Promise<number | null> {
	const pending = pendingSpendReads.get(key)
	if (pending) {
		return pending
	}
	const read = limitSpendReads(() => readLiteLLMKeySpend(key)).finally(() => pendingSpendReads.delete(key))
	pendingSpendReads.set(key, read)
	return read
}

// Coalesce identical pages across concurrent console loads. On older proxies or incomplete key identifiers use bounded single reads.
const pendingSpendPages = new Map<string, Promise<Map<string, number> | null>>()
function readSpendPage(rows: { litellmVirtualKey: string | null }[]): Promise<Map<string, number> | null> {
	const keys = rows.flatMap((row) => row.litellmVirtualKey ?? [])
	if (keys.length < 2) {
		return Promise.resolve(null)
	}
	const page = JSON.stringify(keys)
	const pending = pendingSpendPages.get(page)
	if (pending) {
		return pending
	}
	const read = limitSpendReads(() => readLiteLLMSpends(keys)).finally(() => pendingSpendPages.delete(page))
	pendingSpendPages.set(page, read)
	return read
}

// Keep the initial payload small and use larger pages to finish the global sorts.
export const ADMIN_CONSOLE_FIRST_PAGE_SIZE = 100
export const ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE = 500

// the bytes one embedded Resource attributes. a float4 dimension is four bytes wide
const EMBED_BYTES = EMBED_DIMENSIONS * 4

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
 * One row per user for the admin table: status, topic and team counts, attributed storage, and month-to-date variable cost against their budget.
 */
export async function loadAdminUsers(after?: string): Promise<AdminUserRow[]> {
	// the base user rows, the per-user topic and team counts, the attributed storage
	const monthStart = startOfUtcMonth(new Date())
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
		.where(after ? gt(users.id, after) : undefined)
		.orderBy(users.id)
		.limit(after ? ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE : ADMIN_CONSOLE_FIRST_PAGE_SIZE)
	if (!userRows.length) {
		return []
	}
	// Restrict the grouped reads to this stable user window.
	const userIds = userRows.map((row) => row.id)
	const [topicCountRows, teamCountRows, storageByUser, scanSpendRows, chatSpendRows, inspectionSpendRows] =
		await Promise.all([
			db
				.select({ ownerId: topics.ownerId, count: count() })
				.from(topics)
				.where(inArray(topics.ownerId, userIds))
				.groupBy(topics.ownerId),
			db
				.select({ userId: teamMembers.userId, count: count() })
				.from(teamMembers)
				.where(and(eq(teamMembers.isActive, true), inArray(teamMembers.userId, userIds)))
				.groupBy(teamMembers.userId),
			loadAttributedStorage(userIds),
			db
				.select({ ownerId: scans.ownerId, dollars: sql<string>`coalesce(sum(${scans.cost}), 0)` })
				.from(scans)
				.where(and(gte(scans.startedAt, monthStart), inArray(scans.ownerId, userIds)))
				.groupBy(scans.ownerId),
			db
				.select({ userId: chatTurns.userId, dollars: sql<string>`coalesce(sum(${chatTurns.cost}), 0)` })
				.from(chatTurns)
				.where(and(gte(chatTurns.createdAt, monthStart), inArray(chatTurns.userId, userIds)))
				.groupBy(chatTurns.userId),
			// an Inspection bills the Topic's owner, and keeps counting after the Topic is deleted
			db
				.select({ ownerId: inspections.ownerId, dollars: sql<string>`coalesce(sum(${inspections.cost}), 0)` })
				.from(inspections)
				.where(and(gte(inspections.startedAt, monthStart), inArray(inspections.ownerId, userIds)))
				.groupBy(inspections.ownerId),
		])

	// Read the current window together and fall back only if it could not be matched safely.
	const spends = await readSpendPage(userRows)
	const userSpends = await Promise.all(
		userRows.map(async (user) => {
			const spendDollars = user.litellmVirtualKey
				? (spends?.get(user.litellmVirtualKey) ?? (await readAdminSpend(user.litellmVirtualKey)))
				: null
			return [user.id, spendDollars] as const
		}),
	)
	const spendByUser = new Map(userSpends)
	const topicCountByUser = new Map(topicCountRows.map((topicCountRow) => [topicCountRow.ownerId, topicCountRow.count]))
	const teamCountByUser = new Map(teamCountRows.map((teamCountRow) => [teamCountRow.userId, teamCountRow.count]))

	// the app's own totals keyed by user, in cents
	const scanSpendByUser = new Map(
		scanSpendRows.map((scanSpendRow) => [scanSpendRow.ownerId, toCentsFromDollars(Number(scanSpendRow.dollars))]),
	)
	const chatSpendByUser = new Map(
		chatSpendRows.map((chatSpendRow) => [chatSpendRow.userId, toCentsFromDollars(Number(chatSpendRow.dollars))]),
	)
	const inspectionSpendByUser = new Map(
		inspectionSpendRows.map(({ ownerId, dollars }) => [ownerId, toCentsFromDollars(Number(dollars))]),
	)

	// assemble each row, converting the observed dollar spend to cents and resolving the budget
	return userRows.map((user) => {
		const spendDollars = spendByUser.get(user.id) ?? null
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
			scanSpendCents: scanSpendByUser.get(user.id) ?? 0,
			chatSpendCents: chatSpendByUser.get(user.id) ?? 0,
			inspectionSpendCents: inspectionSpendByUser.get(user.id) ?? 0,
			budgetOverrideCents: user.budgetOverrideCents,
			budgetCents: userBudgetCents({
				isAdmin: isAdminRole(user.role),
				plan: user.plan,
				budgetOverrideCents: user.budgetOverrideCents,
			}),
		}
	})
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
 * One row per team for the admin table: the team's status, its member and topic counts, and month-to-date spend across its topics.
 * Teams are never billed: each cost here was already billed to its topic's owner or chatting member.
 */
export async function loadAdminTeams(after?: string): Promise<AdminTeamRow[]> {
	// the team rows, the active member count, and each team's topic count, all in parallel
	const teamRows = await db
		.select({
			teamId: teams.id,
			name: teams.name,
			isPublic: teams.isPublic,
			createdAt: teams.createdAt,
			avatarKey: teams.avatarKey,
		})
		.from(teams)
		.where(after ? gt(teams.id, after) : undefined)
		.orderBy(teams.id)
		.limit(after ? ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE : ADMIN_CONSOLE_FIRST_PAGE_SIZE)
	const teamIds = teamRows.map((team) => team.teamId)
	if (!teamIds.length) {
		return []
	}

	// Read counts and spend only for the current page.
	const [memberCountRows, topicCountRows, spendByTeam] = await Promise.all([
		// each team's active member count
		db
			.select({ teamId: teamMembers.teamId, count: count() })
			.from(teamMembers)
			.where(and(inArray(teamMembers.teamId, teamIds), eq(teamMembers.isActive, true)))
			.groupBy(teamMembers.teamId),
		db
			.select({ teamId: topics.teamId, count: count() })
			.from(topics)
			.where(inArray(topics.teamId, teamIds))
			.groupBy(topics.teamId),
		toSpendByTeamId(teamIds),
	])

	// member and topic counts are mapped to team id
	const memberCountByTeam = new Map(
		memberCountRows.map((memberCountRow) => [memberCountRow.teamId, memberCountRow.count]),
	)
	const topicCountByTeam = new Map(topicCountRows.map((topicCountRow) => [topicCountRow.teamId, topicCountRow.count]))

	// return the rows of the teams table
	return teamRows.map((team) => {
		return {
			teamId: team.teamId,
			name: team.name,
			isPublic: team.isPublic,
			createdAt: team.createdAt.toISOString(),
			avatarVersion: toAvatarKeyVersion(team.avatarKey),
			memberCount: memberCountByTeam.get(team.teamId) ?? 0,
			topicCount: topicCountByTeam.get(team.teamId) ?? 0,
			scanSpendCents: spendByTeam.get(team.teamId)?.scanCents ?? 0,
			chatSpendCents: spendByTeam.get(team.teamId)?.chatCents ?? 0,
		}
	})
}

/**
 * The totals summary from the already-loaded user rows, plus net web revenue and the derived contribution.
 */
export async function loadAdminTotals(userRows: AdminUserRow[]): Promise<AdminTotals> {
	// sum the per-user attributed storage and observed variable cost across the platform
	const attributedBytes = userRows.reduce((sum, userRow) => sum + userRow.attributedBytes, 0)
	const monthVariableCostCents = userRows.reduce((sum, userRow) => sum + (userRow.monthVariableCostCents ?? 0), 0)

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

// attributed storage in bytes per user: distinct resource content + embedding bytes + attachment bytes across their topics
async function loadAttributedStorage(userIds: string[]): Promise<Map<string, number>> {
	// distinct (owner, resource) pairs so the same Resource in two of a user's topics counts once
	const userResources = db
		.selectDistinct({ userId: topics.ownerId, resourceId: findings.resourceId })
		.from(topics)
		.innerJoin(findings, eq(findings.topicId, topics.id))
		.where(inArray(topics.ownerId, userIds))
		.as("user_resources")

	// content bytes summed per user, and how many of those distinct resources have an embedding
	const contentRows = await db
		.select({
			userId: userResources.userId,
			contentBytes: sql<number>`coalesce(sum(coalesce(${resources.contentBytes}, octet_length(coalesce(${resources.content}, '')))), 0)`,
			embeddedCount: sql<number>`count(*) filter (where ${resources.embedding} is not null)`,
		})
		.from(userResources)
		.innerJoin(resources, eq(resources.id, userResources.resourceId))
		.groupBy(userResources.userId)

	// attachment bytes across all topics per user
	const attachmentRows = await db
		.select({ userId: topics.ownerId, bytes: sql<number>`coalesce(sum(${attachments.byteSize}), 0)` })
		.from(topics)
		.innerJoin(attachments, eq(attachments.topicId, topics.id))
		.where(inArray(topics.ownerId, userIds))
		.groupBy(topics.ownerId)

	// combine content + embedding + attachment bytes per user. postgres returns the aggregates as strings, so coerce
	const bytesByUser = new Map<string, number>()
	for (const contentRow of contentRows) {
		bytesByUser.set(contentRow.userId, Number(contentRow.contentBytes) + Number(contentRow.embeddedCount) * EMBED_BYTES)
	}

	// add attachment bytes onto each user's running total
	for (const attachmentRow of attachmentRows) {
		bytesByUser.set(attachmentRow.userId, (bytesByUser.get(attachmentRow.userId) ?? 0) + Number(attachmentRow.bytes))
	}

	// kept chat attachments attribute to the user who kept them, not to the topic's owner
	const chatAttachmentRows = await db
		.select({ userId: chatAttachments.userId, bytes: sql<number>`coalesce(sum(${chatAttachments.byteSize}), 0)` })
		.from(chatAttachments)
		.where(inArray(chatAttachments.userId, userIds))
		.groupBy(chatAttachments.userId)

	// add kept bytes onto each user's running total
	for (const chatAttachmentRow of chatAttachmentRows) {
		bytesByUser.set(
			chatAttachmentRow.userId,
			(bytesByUser.get(chatAttachmentRow.userId) ?? 0) + Number(chatAttachmentRow.bytes),
		)
	}
	return bytesByUser
}
