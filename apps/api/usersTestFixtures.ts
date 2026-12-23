// the account close test fixtures that the users tests share: the hooks each test file registers, a workflow start
// that succeeds, and the rows that a close's queries return
import { afterEach, beforeEach, mock, spyOn } from "bun:test"
import { restoreConnectionPool, type SentQuery } from "@carlnotes/db/connectionPoolStub"
import * as jobLease from "@carlnotes/db/jobLease"
import { restoreRedisClient } from "@carlnotes/db/redisClientStub"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"

/**
 * Registers the hooks of a users test file: each close start takes its account's lease at once, so no test depends on
 * the lease's queries, and the connection pool, the Redis client, the spies, and the environment are put back after.
 */
export function registerUsersTestHooks(): void {
	// take each close start's lease at once
	beforeEach(() => {
		spyOn(jobLease, "runWithJobLease").mockImplementation(({ runTask }) => runTask(new AbortController().signal))
	})

	// put the environment's edge purge settings and Redis url back after each test
	const restoreEnvSettings = saveEnvSettings(["REDIS_URL"])
	afterEach(() => {
		delete Bun.env.CLOUDFLARE_ZONE_ID
		delete Bun.env.CLOUDFLARE_API_TOKEN
		restoreEnvSettings()

		// put the connection pool's own query, the Redis client, and the spies back. restoreRedisClient reads REDIS_URL
		restoreConnectionPool()
		restoreRedisClient()
		mock.restore()
	})
}

/**
 * Stubs a workflow start that succeeds, and returns the spy that records it.
 */
export function stubAccountCloseStart(): ReturnType<typeof spyOn<typeof temporalClient, "startWorkflowOnce">> {
	return spyOn(temporalClient, "startWorkflowOnce").mockResolvedValue(undefined)
}

// the user row's LiteLLM key, and when its close started if it is closing
type ClosingUserRowOptions = { litellmVirtualKey?: string | null; closingAt?: Date | null }

/**
 * Returns the rows for a query that a close sends: the user row with the given LiteLLM key and closing time for its
 * select, and no rows for the rest.
 */
export function toClosingUserRows(
	{ text }: Pick<SentQuery, "text">,
	{ litellmVirtualKey = null, closingAt = null }: ClosingUserRowOptions = {},
): unknown[] {
	return text.includes('"litellm_virtual_key", "closing_at" from "users"')
		? [["user-1", litellmVirtualKey, closingAt?.toISOString() ?? null]]
		: []
}
