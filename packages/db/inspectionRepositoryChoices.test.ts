import { afterEach, expect, test } from "bun:test"
import { FREE_USER_ACCESS_ROW, restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { prioritizeRepositories } from "./inspectionRepositoryChoices"

afterEach(restoreConnectionPool)

function stubChoices(ids: number[]) {
	return stubConnectionPool(({ text }) => {
		// Supply each Inspection kind in repository order.
		if (text.includes('from "users"')) {
			return [FREE_USER_ACCESS_ROW]
		}
		return text.includes('from "topic_repositories"') ? ids.map((id) => [id, null, "owner", "name", "public"]) : []
	})
}

test("write one owner-scoped position per repository across Inspection kinds", async () => {
	const queries = stubChoices([7, 7, 9])
	expect(await prioritizeRepositories("owner", [9, 7])).toBe(true)
	const writes = queries.filter((query) => query.text.startsWith("update"))
	expect(queries[0]?.text).toContain("for update")
	expect(writes).toHaveLength(1)
	// Check both the one-based values and the owner restriction.
	expect(writes[0]?.values.slice(-5)).toEqual([9, 1, 7, 2, "owner"])
	expect(writes[0]?.text).toContain('"next_inspection_check_at"')
})

test("empty or stale selections need no update", async () => {
	const empty = stubChoices([])
	expect(await prioritizeRepositories("owner", [])).toBe(true)
	expect(empty.some((query) => query.text.startsWith("update"))).toBe(false)
	// Reject a stale repository list with the same length.
	const stale = stubChoices([1, 2])
	expect(await prioritizeRepositories("owner", [1, 3])).toBe(false)
	expect(stale.some((query) => query.text.startsWith("update"))).toBe(false)
})
