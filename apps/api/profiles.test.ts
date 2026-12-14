// profile tests: a closing account's profile, its page read, and its Dashboards read as missing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { dashboardsRoute } from "./dashboard/dashboardsRoute"
import { profilePageReadRoute } from "./profilePageRead"
import { profilesRoute } from "./profiles"

// the connection pool, the Redis client, and every spy back after each test
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// user-1's row as the profile's user read selects it
const USER_ROW = ["user-1", "vienna", "2026-01-01T00:00:00.000Z", null, null, null, 0]

// a closing account is still in the users table, so only a read that leaves out closing accounts misses it
test("a closing account's profile, page read, and Dashboards are not found", async () => {
	// a Redis with no copies, a quiet console, and a users read that finds user-1 unless it leaves out closing accounts
	stubRedisClient()
	spyOn(console, "error").mockImplementation(() => {})
	stubConnectionPool(({ text }) =>
		text.includes('from "users"') && !text.includes('"closing_at" is null') ? [USER_ROW] : [],
	)

	// each read of the account is not found
	for (const [route, path] of [
		[profilesRoute, "/profiles/user-1"],
		[profilePageReadRoute, "/profiles/user-1/page"],
		[dashboardsRoute, "/dashboards/topicDashboard/user-1"],
		[dashboardsRoute, "/dashboards/podcastDashboard/user-1/page"],
	] as const) {
		expect({ path, status: (await route.request(path)).status }).toEqual({ path, status: 404 })
	}
})
