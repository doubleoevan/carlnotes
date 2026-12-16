import type { AdminTeamTotals, AdminUserTotals } from "@carlnotes/contracts/admin"
import { teamSortValues, userSortValues } from "@carlnotes/contracts/adminSort"
import { isAdminRole, isPaidPlan, plans } from "@carlnotes/contracts/enums"
import { DEFAULT_PAGE_SIZE, type SortValue, type TableQuery, toSortedRows } from "@carlnotes/contracts/pagination"
import {
	ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE,
	ADMIN_CONSOLE_FIRST_PAGE_SIZE,
	loadAdminTeams,
	loadAdminUsers,
} from "./adminConsole"

// finish one batch before requesting the next
async function* readAdminBatches<Row>(
	load: (after?: string) => Promise<Row[]>,
	id: (row: Row) => string,
	signal: AbortSignal,
) {
	// start batching without a cursor
	let after: string | undefined
	while (true) {
		signal.throwIfAborted()
		// yield rows until the last partial batch
		const batch = await load(after)
		yield batch
		if (batch.length < (after ? ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE : ADMIN_CONSOLE_FIRST_PAGE_SIZE)) {
			break
		}
		// require the cursor to advance
		const lastRow = batch.at(-1)
		if (!lastRow || id(lastRow) === after) {
			throw new Error("Admin cursor did not advance")
		}
		after = id(lastRow)
	}
}

// use only the table's own sort keys
function toAdminSortValue<Row>(query: TableQuery, values: Record<string, (row: Row) => SortValue>) {
	return query.sortKey && Object.hasOwn(values, query.sortKey) ? values[query.sortKey] : undefined
}

// read each batch once and add its totals, including live proxy spend
async function readAdminTablePage<Row>(
	query: TableQuery,
	load: (after?: string) => Promise<Row[]>,
	id: (row: Row) => string,
	values: Record<string, (row: Row) => SortValue>,
	include: (row: Row) => boolean,
	signal: AbortSignal,
): Promise<Row[]> {
	// derive the requested offset and ordering
	const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE
	const pageOffset = (query.page ?? 0) * pageSize
	const sortValue = toAdminSortValue(query, values)
	// track matching rows and the last page
	let rows: Row[] = []
	let matchingRowCount = 0
	let lastPageRows: Row[] = []
	for await (const batch of readAdminBatches(load, id, signal)) {
		// filter each batch before sorting
		const matchingRows = batch.filter(include)
		if (sortValue) {
			rows = toSortedRows({
				rows: rows.concat(matchingRows),
				valueOfRow: sortValue,
				isDescending: !!query.descending,
			}).slice(0, pageOffset + pageSize)
			matchingRowCount += matchingRows.length
			continue
		}
		// keep the requested rows and the last page in case a deletion shortens the table
		const startIndexInBatch = Math.max(0, pageOffset - matchingRowCount)
		rows.push(...matchingRows.slice(startIndexInBatch, Math.max(0, pageOffset + pageSize - matchingRowCount)))
		matchingRowCount += matchingRows.length
		lastPageRows = lastPageRows.concat(matchingRows).slice(-(matchingRowCount % pageSize || pageSize))
	}
	// fall back to the last page for a stale offset
	const startIndex = Math.min(pageOffset, Math.max(0, (Math.ceil(matchingRowCount / pageSize) - 1) * pageSize))
	if (startIndex !== pageOffset && !sortValue) {
		return lastPageRows
	}
	return sortValue ? rows.slice(startIndex, startIndex + pageSize) : rows
}

/**
 * Loads one page of users with filtered totals and overall plan and block counts.
 */
export async function loadAdminUserTable(query: TableQuery, isBlockedOnly: boolean, signal: AbortSignal) {
	const userTotals: AdminUserTotals = {
		userCount: 0,
		adminCount: 0,
		paidUserCount: 0,
		topicCount: 0,
		teamCount: 0,
		attributedBytes: 0,
		scanSpendCents: 0,
		chatSpendCents: 0,
		inspectionSpendCents: 0,
		monthVariableCostCents: 0,
		budgetCents: 0,
		budgetOverrideCount: 0,
	}
	const planCounts = plans.map(() => 0)
	let blockedUserCount = 0
	const spend = { attributedBytes: 0, monthVariableCostCents: 0 }
	const users = await readAdminTablePage(
		query,
		loadAdminUsers,
		(row) => row.id,
		userSortValues,
		(row) => {
			// count plans and blocked accounts
			const index = plans.indexOf(row.plan)
			planCounts[index] = (planCounts[index] ?? 0) + 1
			blockedUserCount += Number(row.isAdminBlocked)
			// accumulate storage and usage costs
			spend.attributedBytes += row.attributedBytes
			spend.monthVariableCostCents += row.monthVariableCostCents ?? 0
			// apply the blocked account filter
			if (isBlockedOnly && !row.isAdminBlocked) {
				return false
			}
			// update totals for matching users
			userTotals.userCount++
			userTotals.adminCount += Number(isAdminRole(row.role))
			userTotals.paidUserCount += Number(isPaidPlan(row.plan))
			userTotals.budgetOverrideCount += Number(row.budgetOverrideCents !== null)
			for (const key of [
				"topicCount",
				"teamCount",
				"attributedBytes",
				"scanSpendCents",
				"chatSpendCents",
				"inspectionSpendCents",
				"monthVariableCostCents",
				"budgetCents",
			] as const) {
				userTotals[key] += row[key] ?? 0
			}
			return true
		},
		signal,
	)
	return { users, userTotals, planCounts, blockedUserCount, spend }
}

/**
 * Loads one page of teams and totals across all teams.
 */
export async function loadAdminTeamTable(query: TableQuery, signal: AbortSignal) {
	const teamTotals: AdminTeamTotals = {
		teamCount: 0,
		publicCount: 0,
		memberCount: 0,
		topicCount: 0,
		scanSpendCents: 0,
		chatSpendCents: 0,
	}
	const teams = await readAdminTablePage(
		query,
		loadAdminTeams,
		(row) => row.teamId,
		teamSortValues,
		(row) => {
			teamTotals.teamCount++
			teamTotals.publicCount += Number(row.isPublic)
			for (const key of ["memberCount", "topicCount", "scanSpendCents", "chatSpendCents"] as const) {
				teamTotals[key] += row[key]
			}
			return true
		},
		signal,
	)
	return { teams, teamTotals }
}
