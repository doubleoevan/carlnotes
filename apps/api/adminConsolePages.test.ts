import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { AdminUserRow } from "@carlnotes/contracts/admin"
import * as admin from "./adminConsole"
import { loadAdminUserTable } from "./adminConsolePages"

afterEach(() => mock.restore())

test("global order, totals and blocked filters span every batch without a full response", async () => {
	// split a tie across batches and check every table page
	const rows = Array.from(
		{ length: 617 },
		(_, i) =>
			({
				id: String(i),
				username: i % 2 ? "Aa" : "aa",
				isAdminBlocked: i % 3 === 0,
				plan: "free",
				role: "user",
				attributedBytes: 2,
				monthVariableCostCents: 3,
				budgetOverrideCents: null,
			}) as AdminUserRow,
	)
	spyOn(admin, "loadAdminUsers").mockImplementation(async (after) => {
		const start = after === undefined ? 0 : Number(after) + 1
		return rows.slice(
			start,
			start + (after === undefined ? admin.ADMIN_CONSOLE_FIRST_PAGE_SIZE : admin.ADMIN_CONSOLE_CONTINUATION_PAGE_SIZE),
		)
	})
	const signal = new AbortController().signal
	// compare the default order with sorting by username
	for (const sortKey of [undefined, "user"]) {
		const collectedUserIds: string[] = []
		for (let page = 0; page < 5; page++) {
			// check each page of users
			const userTablePage = await loadAdminUserTable({ page, pageSize: 50, sortKey }, true, signal)
			expect(userTablePage.users.length).toBeLessThanOrEqual(50)
			expect(userTablePage.spend).toEqual({ attributedBytes: 1234, monthVariableCostCents: 1851 })
			expect(userTablePage.userTotals.userCount).toBe(206)
			expect(userTablePage.blockedUserCount).toBe(206)
			// collect ids and check the final page
			collectedUserIds.push(...userTablePage.users.map((row) => row.id))
		}
		expect(collectedUserIds).toEqual(rows.filter((row) => row.isAdminBlocked).map((row) => row.id))
		const lastUserPage = await loadAdminUserTable({ page: 999, pageSize: 50, sortKey }, true, signal)
		expect(lastUserPage.users).toEqual(rows.filter((row) => row.isAdminBlocked).slice(200))
	}
})
