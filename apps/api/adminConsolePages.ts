// the admin console's users and teams tables: one page of each in the order the table sorts by, with the totals over
// every row. Postgres sorts, filters and totals, so only the page's rows are read

import type {
	AdminTeamRow,
	AdminTeamTotals,
	AdminTotals,
	AdminUserRow,
	AdminUserTotals,
} from "@carlnotes/contracts/admin"
import type { teamSortValues, userSortValues } from "@carlnotes/contracts/adminSort"
import { isAdminRole, isPaidPlan, plans } from "@carlnotes/contracts/enums"
import type { TableQuery } from "@carlnotes/contracts/pagination"
import { db } from "@carlnotes/db"
import { toOpenAccountFilter } from "@carlnotes/db/accountClosing"
import { toSpendByUserQuery } from "@carlnotes/db/recordedSpend"
import { userStorageTotals } from "@carlnotes/db/schema/storage"
import { teams } from "@carlnotes/db/schema/teams"
import { users } from "@carlnotes/db/schema/users"
import { refreshUserStorageTotals } from "@carlnotes/db/userStorage"
import { and, count, eq, isNotNull, type SQL, sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { loadAdminTeamRows, loadAdminUserRows } from "./adminConsole"
import { userBudgetCents } from "./authorization"
import { toMillisecondSortColumn, toNameSortColumn, toPageWindow, toSortOrder } from "./tableSorts"
import { startOfUtcMonth } from "./topic/quotas"
import {
	toMemberCountsByTeamQuery,
	toSpendByTeamQuery,
	toTeamCountsByUserQuery,
	toTopicCountsByTeamQuery,
	toTopicCountsByUserQuery,
} from "./userAndTeamTotals"

// one page of the users table, its totals, how many users are on each plan and blocked, and the console's own totals
type AdminUserTable = {
	users: AdminUserRow[]
	userTotals: AdminUserTotals
	planCounts: number[]
	blockedUserCount: number
	storageAndCostTotals: Pick<AdminTotals, "attributedBytes" | "monthVariableCostCents">
}

/**
 * Loads one page of users with filtered totals and overall plan and block counts. The cost column of a row is the live
 * proxy spend, and the cost sort and total read the recorded spend.
 */
export async function loadAdminUserTable(
	tableQuery: TableQuery,
	isBlockedOnly: boolean,
	signal: AbortSignal,
): Promise<AdminUserTable> {
	// Include changes since the last sweep before totaling and sorting.
	await refreshUserStorageTotals(signal)
	// the sums of the users with each plan, role and block
	const planRoleTotals = await loadPlanRoleTotals()
	signal.throwIfAborted()

	// the totals of the users that the table shows, and of every user
	const userTotals = toUserTotals(
		planRoleTotals.filter((planRoleTotalsRow) => !isBlockedOnly || planRoleTotalsRow.isAdminBlocked),
	)
	const { attributedBytes, monthVariableCostCents } = toUserTotals(planRoleTotals)
	const planRoleTotalsByPlan = Map.groupBy(planRoleTotals, (planRoleTotalsRow) => planRoleTotalsRow.plan)
	const planCounts = plans.map((plan) => toUserCount(planRoleTotalsByPlan.get(plan) ?? []))
	const blockedUserCount = toUserCount(planRoleTotals.filter((planRoleTotalsRow) => planRoleTotalsRow.isAdminBlocked))

	// the page's rows
	const userIds = await loadUserIdsPage({ tableQuery, isBlockedOnly, userCount: userTotals.userCount })
	signal.throwIfAborted()
	return {
		users: await loadAdminUserRows(userIds),
		userTotals,
		planCounts,
		blockedUserCount,
		storageAndCostTotals: { attributedBytes, monthVariableCostCents },
	}
}

/**
 * Loads one page of teams and totals across all teams.
 */
export async function loadAdminTeamTable(
	tableQuery: TableQuery,
	signal: AbortSignal,
): Promise<{ teams: AdminTeamRow[]; teamTotals: AdminTeamTotals }> {
	// total every team
	const { memberCounts, topicCounts, teamSpend } = toTeamTotalsQueries()
	const [teamTotals] = await db
		.select({
			teamCount: count(),
			publicCount: sql<number>`count(*) filter (where ${teams.isPublic})`.mapWith(Number),
			memberCount: toSum(memberCounts.memberCount),
			topicCount: toSum(topicCounts.topicCount),
			scanSpendCents: toSum(teamSpend.scanSpendCents),
			chatSpendCents: toSum(teamSpend.chatSpendCents),
		})
		// a team with no members, topics or spend still counts
		.from(teams)
		.leftJoin(memberCounts, eq(memberCounts.teamId, teams.id))
		.leftJoin(topicCounts, eq(topicCounts.teamId, teams.id))
		.leftJoin(teamSpend, eq(teamSpend.teamId, teams.id))
	signal.throwIfAborted()
	if (!teamTotals) {
		throw new Error("the teams table has no totals row")
	}

	// the page's rows
	const teamIds = await loadTeamIdsPage(tableQuery, teamTotals.teamCount)
	signal.throwIfAborted()
	return { teams: await loadAdminTeamRows(teamIds), teamTotals }
}

// one plan, role and block, with the sums over its users
type PlanRoleTotals = Awaited<ReturnType<typeof loadPlanRoleTotals>>[number]

// sum the users table's columns for each plan, role and block
async function loadPlanRoleTotals() {
	const { topicCounts, teamCounts, userStorage, userSpend } = toUserTotalsQueries()
	const isAdminBlocked = sql<boolean>`${isNotNull(users.adminBlockedAt)}`
	return (
		db
			.select({
				// the plan, the role and the block, and how many users have them
				plan: users.plan,
				role: users.role,
				isAdminBlocked,
				userCount: count(),
				// the counts and the storage
				topicCount: toSum(topicCounts.topicCount),
				teamCount: toSum(teamCounts.teamCount),
				attributedBytes: toSum(userStorage.attributedBytes),
				// the month's recorded spend. a user without a key has no monthly cost, as on their row
				scanSpendCents: toSum(userSpend.scanCents),
				chatSpendCents: toSum(userSpend.chatCents),
				inspectionSpendCents: toSum(userSpend.inspectionCents),
				monthVariableCostCents:
					sql<number>`coalesce(sum(${userSpend.totalCents}) filter (where ${isNotNull(users.litellmVirtualKey)}), 0)`.mapWith(
						Number,
					),
				// the budget overrides
				budgetOverrideCount: count(users.budgetOverrideCents),
				budgetOverrideCents: toSum(users.budgetOverrideCents),
			})
			.from(users)
			.leftJoin(topicCounts, eq(topicCounts.userId, users.id))
			.leftJoin(teamCounts, eq(teamCounts.userId, users.id))
			.leftJoin(userStorage, eq(userStorage.userId, users.id))
			.leftJoin(userSpend, eq(userSpend.userId, users.id))
			// a closing account counts nowhere
			.where(toOpenAccountFilter())
			.groupBy(users.plan, users.role, isAdminBlocked)
	)
}

// how many users the rows count
function toUserCount(planRoleTotals: PlanRoleTotals[]): number {
	return planRoleTotals.reduce((userCount, planRoleTotalsRow) => userCount + planRoleTotalsRow.userCount, 0)
}

// add up the rows into the totals the users table shows
function toUserTotals(planRoleTotals: PlanRoleTotals[]): AdminUserTotals {
	const toTotal = (toRowValue: (planRoleTotalsRow: PlanRoleTotals) => number): number =>
		planRoleTotals.reduce((total, planRoleTotalsRow) => total + toRowValue(planRoleTotalsRow), 0)
	return {
		// the users and what they own
		userCount: toUserCount(planRoleTotals),
		adminCount: toUserCount(planRoleTotals.filter((planRoleTotalsRow) => isAdminRole(planRoleTotalsRow.role))),
		paidUserCount: toUserCount(planRoleTotals.filter((planRoleTotalsRow) => isPaidPlan(planRoleTotalsRow.plan))),
		topicCount: toTotal((planRoleTotalsRow) => planRoleTotalsRow.topicCount),
		teamCount: toTotal((planRoleTotalsRow) => planRoleTotalsRow.teamCount),
		attributedBytes: toTotal((planRoleTotalsRow) => planRoleTotalsRow.attributedBytes),
		// the month's spend
		scanSpendCents: toTotal((planRoleTotalsRow) => planRoleTotalsRow.scanSpendCents),
		chatSpendCents: toTotal((planRoleTotalsRow) => planRoleTotalsRow.chatSpendCents),
		inspectionSpendCents: toTotal((planRoleTotalsRow) => planRoleTotalsRow.inspectionSpendCents),
		monthVariableCostCents: toTotal((planRoleTotalsRow) => planRoleTotalsRow.monthVariableCostCents),
		// a user without an override has the budget of their plan or role
		budgetCents: toTotal(({ plan, role, userCount, budgetOverrideCount, budgetOverrideCents }) => {
			const planRoleBudgetCents = userBudgetCents({ isAdmin: isAdminRole(role), plan, budgetOverrideCents: null })
			return budgetOverrideCents + (userCount - budgetOverrideCount) * planRoleBudgetCents
		}),
		budgetOverrideCount: toTotal((planRoleTotalsRow) => planRoleTotalsRow.budgetOverrideCount),
	}
}

// the table's query, whether it lists blocked users alone, and how many users it lists
type LoadUserIdsPageOptions = { tableQuery: TableQuery; isBlockedOnly: boolean; userCount: number }

// read the ids of the page's users in the order the table sorts by. Postgres leaves out each aggregate the sort does
// not use
async function loadUserIdsPage({ tableQuery, isBlockedOnly, userCount }: LoadUserIdsPageOptions): Promise<string[]> {
	const { topicCounts, teamCounts, userStorage, userSpend } = toUserTotalsQueries()
	const sortColumns: Record<keyof typeof userSortValues, SQL> = {
		// the account's own columns
		user: toNameSortColumn(sql`${users.username}`),
		email: toNameSortColumn(sql`${users.email}`),
		role: toNameSortColumn(sql`${users.role}::text`),
		plan: toNameSortColumn(sql`${users.plan}::text`),
		signup: toMillisecondSortColumn(users.createdAt),
		lastLogin: sql`coalesce(${toMillisecondSortColumn(users.lastLoginAt)}, '-infinity')`,
		// the counts and the storage
		topics: toZeroIfNull(topicCounts.topicCount),
		teams: toZeroIfNull(teamCounts.teamCount),
		storage: toZeroIfNull(userStorage.attributedBytes),
		// the month's recorded spend and the override
		scans: toZeroIfNull(userSpend.scanCents),
		chat: toZeroIfNull(userSpend.chatCents),
		inspections: toZeroIfNull(userSpend.inspectionCents),
		cost: sql`case when ${isNotNull(users.litellmVirtualKey)} then ${toZeroIfNull(userSpend.totalCents)} end`,
		override: sql`${users.budgetOverrideCents}`,
	}

	// one page of ids. rows that tie are ordered by id
	const { pageSize, offset } = toPageWindow({ ...tableQuery, rowCount: userCount })
	const userRows = await db
		.select({ id: users.id })
		.from(users)
		.leftJoin(topicCounts, eq(topicCounts.userId, users.id))
		.leftJoin(teamCounts, eq(teamCounts.userId, users.id))
		.leftJoin(userStorage, eq(userStorage.userId, users.id))
		.leftJoin(userSpend, eq(userSpend.userId, users.id))
		// a closing account leaves the list once its close starts
		.where(and(toOpenAccountFilter(), isBlockedOnly ? isNotNull(users.adminBlockedAt) : undefined))
		.orderBy(...toSortOrder(tableQuery, sortColumns), users.id)
		.limit(pageSize)
		.offset(offset)
	return userRows.map((userRow) => userRow.id)
}

// read the ids of the page's teams in the order the table sorts by
async function loadTeamIdsPage(tableQuery: TableQuery, teamCount: number): Promise<string[]> {
	// each column's sort expression
	const { memberCounts, topicCounts, teamSpend } = toTeamTotalsQueries()
	const sortColumns: Record<keyof typeof teamSortValues, SQL> = {
		team: toNameSortColumn(sql`${teams.name}`),
		visibility: sql`${teams.isPublic}`,
		created: toMillisecondSortColumn(teams.createdAt),
		members: toZeroIfNull(memberCounts.memberCount),
		topics: toZeroIfNull(topicCounts.topicCount),
		scans: toZeroIfNull(teamSpend.scanSpendCents),
		chat: toZeroIfNull(teamSpend.chatSpendCents),
	}

	// one page of ids
	const { pageSize, offset } = toPageWindow({ ...tableQuery, rowCount: teamCount })
	const teamRows = await db
		.select({ id: teams.id })
		.from(teams)
		.leftJoin(memberCounts, eq(memberCounts.teamId, teams.id))
		.leftJoin(topicCounts, eq(topicCounts.teamId, teams.id))
		.leftJoin(teamSpend, eq(teamSpend.teamId, teams.id))
		// the table's order. rows that tie are ordered by id
		.orderBy(...toSortOrder(tableQuery, sortColumns), teams.id)
		.limit(pageSize)
		.offset(offset)
	return teamRows.map((teamRow) => teamRow.id)
}

// the grouped subqueries that the users table joins by user
function toUserTotalsQueries() {
	return {
		topicCounts: toTopicCountsByUserQuery(),
		teamCounts: toTeamCountsByUserQuery(),
		userStorage: userStorageTotals,
		userSpend: toSpendByUserQuery(startOfUtcMonth(new Date())),
	}
}

// the grouped subqueries that the teams table joins by team
function toTeamTotalsQueries() {
	return {
		memberCounts: toMemberCountsByTeamQuery(),
		topicCounts: toTopicCountsByTeamQuery(),
		teamSpend: toSpendByTeamQuery(startOfUtcMonth(new Date())),
	}
}

// a grouped query's column, or 0 for a user or team that the query has no row for
function toZeroIfNull(column: AnyPgColumn | SQL | SQL.Aliased): SQL {
	return sql`coalesce(${column}, 0)`
}

// a column's sum, or 0 if every value is empty
function toSum(column: AnyPgColumn | SQL | SQL.Aliased): SQL<number> {
	return sql<number>`coalesce(sum(${column}), 0)`.mapWith(Number)
}
