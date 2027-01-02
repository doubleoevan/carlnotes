// the repository limit test, with a user at the limit, a user without a repository and an admin
import { afterEach, expect, test } from "bun:test"
import { ADMIN_USER_ACCESS_ROW, restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { isOverRepositoryLimit } from "./inspectionPlan"

// put the connection pool's own query back after each test
afterEach(restoreConnectionPool)

// the repository limit counts the distinct repositories of the inspection Topics that a user owns now
test("isOverRepositoryLimit is true only for a new repository of a user at the limit", async () => {
	// limit-1 is on Enterprise and inspects repository 1. admin-1 is an admin and inspects it too
	stubConnectionPool(({ text, values }) => {
		if (text.includes('from "topic_repositories"')) {
			return values.includes("none-1") ? [] : [[1]]
		}
		return values.includes("admin-1") ? [ADMIN_USER_ACCESS_ROW] : [["user", "enterprise", null]]
	})

	// only the second repository of limit-1 is over the limit
	expect(await isOverRepositoryLimit("limit-1", 2)).toBe(true)
	expect(await isOverRepositoryLimit("limit-1", 1)).toBe(false)
	expect(await isOverRepositoryLimit("none-1", 2)).toBe(false)

	// an admin is never over the limit
	expect(await isOverRepositoryLimit("admin-1", 2)).toBe(false)
})
