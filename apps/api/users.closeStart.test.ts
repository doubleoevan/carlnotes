// account close start tests: a close with a failed revocation before it begins and after it has begun, both close
// routes while Redis is unreachable, the close's start of its workflow, a close while another start runs, a second
// close that runs every step again, and a start, a subscription cancel, an Apple revoke, or a key delete that fails

import { expect, spyOn, test } from "bun:test"
import { ADMIN_USER_ACCESS_ROW, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as jobLease from "@carlnotes/db/jobLease"
import { stubRedisClient, stubUnreachableRedisClient } from "@carlnotes/db/redisClientStub"
import * as sessions from "@carlnotes/db/sessions"
import * as litellmProxy from "@carlnotes/models/litellmProxy"
import * as temporalClient from "@carlnotes/pipeline/temporalClient"
import * as monitoring from "@carlnotes/server/monitoring"
import { TEST_ANALYTICS_PROPERTIES } from "./analyticsTestFixtures"
import * as appleProvider from "./appleProvider"
import * as billing from "./billing"
import { toSignedInApp } from "./testSession"
import { startAccountClose, usersRoute } from "./users"
import { registerUsersTestHooks, stubAccountCloseStart, toClosingUserRows } from "./usersTestFixtures"

// put back what each test stubs, and take each close start's lease at once
registerUsersTestHooks()

// a failed revocation, and a connection pool that counts its queries and returns no rows
function stubFailedRevocation(): { readSentQueryCount: () => number } {
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(false)

	// every query returns no rows and is counted
	const sentQueries = stubConnectionPool()
	return { readSentQueryCount: () => sentQueries.length }
}

// a configured Redis that is unreachable stops the close before anything is changed
test("closing an account while a configured Redis is unreachable changes nothing", async () => {
	Bun.env.REDIS_URL = "redis://localhost:6379"
	const { readSentQueryCount } = stubFailedRevocation()
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("unavailable")
	expect(readSentQueryCount()).toBe(0)
})

// without a configured Redis there is nothing to sign out of, so the close goes on
test("closing an account without a configured Redis goes on", async () => {
	delete Bun.env.REDIS_URL
	const { readSentQueryCount } = stubFailedRevocation()
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("missing")
	expect(readSentQueryCount()).toBeGreaterThan(0)
})

// the error both close routes respond with while Redis is unreachable
const ACCOUNT_CLOSE_UNAVAILABLE_ERROR = "closing an account is unavailable for a moment. try again"

// whether a sent query writes a row
function isWriteQuery({ text }: SentQuery): boolean {
	return /^(insert|update|delete) /.test(text)
}

// whether a sent query sets or clears the user row's closing mark
function isClosingMarkWrite({ text }: SentQuery): boolean {
	return text.startsWith('update "users"') && text.includes('"closing_at" =')
}

// a configured Redis that no command reaches, and a connection pool that returns admin-1's access row and user-1's
// row. returns each query sent
function stubCloseWithUnreachableRedis(): SentQuery[] {
	// the Redis url set, with a client that never connects and its failure log quiet
	Bun.env.REDIS_URL = "redis://localhost:6379"
	stubUnreachableRedisClient()
	spyOn(console, "error").mockImplementation(() => {})

	// admin-1 reads as an admin, and the close reads user-1's row
	return stubConnectionPool(({ text, values }) => {
		if (text.includes('"role"') && values.includes("admin-1")) {
			return [ADMIN_USER_ACCESS_ROW]
		}
		return toClosingUserRows({ text })
	})
}

// a user who closes their own account while Redis is unreachable gets a 503 with the account and its sessions
// unchanged, and the same close starts once Redis responds again
test("a user's own close responds 503 while a configured Redis is unreachable, and starts once Redis responds again", async () => {
	// a configured Redis that is unreachable, with user-1 signed in
	const sentQueries = stubCloseWithUnreachableRedis()
	const startSpy = stubAccountCloseStart()
	const app = toSignedInApp(usersRoute, "user-1")

	// the close is unavailable, and nothing is written
	const unavailableResponse = await app.request("/users/me", { method: "DELETE" })
	expect(unavailableResponse.status).toBe(503)
	expect(await unavailableResponse.json()).toEqual({ error: ACCOUNT_CLOSE_UNAVAILABLE_ERROR })
	expect(sentQueries.some(isWriteQuery)).toBe(false)
	expect(startSpy).not.toHaveBeenCalled()

	// Redis responds again, and the same close is accepted with its workflow started
	stubRedisClient()
	const closedResponse = await app.request("/users/me", { method: "DELETE" })
	expect(closedResponse.status).toBe(202)
	expect(await closedResponse.json()).toEqual({ ok: true })
	expect(startSpy).toHaveBeenCalledTimes(1)
})

// an admin who closes another user's account while Redis is unreachable gets the same 503, with nothing written
test("an admin's close of another account responds 503 while a configured Redis is unreachable", async () => {
	const sentQueries = stubCloseWithUnreachableRedis()
	const response = await toSignedInApp(usersRoute, "admin-1").request("/admin/users/user-1", { method: "DELETE" })
	expect(response.status).toBe(503)
	expect(await response.json()).toEqual({ error: ACCOUNT_CLOSE_UNAVAILABLE_ERROR })
	expect(sentQueries.some(isWriteQuery)).toBe(false)
})

// a close cancels the account's billing and key, marks it closing, signs it out of Postgres too, and starts its workflow
// under the account's id
test("a close marks the account closing, deletes its credentials, and starts its workflow", async () => {
	// no configured Redis, a user with a LiteLLM key, and a spy on the key delete and the start
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	const deleteLiteLLMKeySpy = spyOn(litellmProxy, "deleteLiteLLMKey").mockResolvedValue(undefined)
	const startSpy = stubAccountCloseStart()
	const sentQueries = stubConnectionPool((sentQuery) =>
		sentQuery.text.includes('"role"') && sentQuery.values.includes("admin-1")
			? [ADMIN_USER_ACCESS_ROW]
			: toClosingUserRows(sentQuery, { litellmVirtualKey: "sk-stored" }),
	)

	// an admin's close is accepted
	const closeResponse = await toSignedInApp(usersRoute, "admin-1").request("/admin/users/user-1", { method: "DELETE" })
	expect(closeResponse.status).toBe(202)
	expect(await closeResponse.json()).toEqual({ ok: true })

	// the LiteLLM key is deleted, and the user row stays for the workflow
	expect(deleteLiteLLMKeySpy.mock.calls).toEqual([["sk-stored"]])
	expect(sentQueries.some(({ text }) => text.startsWith('delete from "users"'))).toBe(false)

	// the mark is set before each credential table is cleared of the account's rows
	const markIndex = sentQueries.findIndex(isClosingMarkWrite)
	expect(markIndex).toBeGreaterThan(-1)
	for (const credentialTable of [
		"sessions",
		"agent_api_keys",
		"oauth_access_tokens",
		"oauth_refresh_tokens",
		"episode_feed_tokens",
	]) {
		const credentialDeleteIndex = sentQueries.findIndex(({ text }) =>
			text.startsWith(`delete from "${credentialTable}"`),
		)
		expect(credentialDeleteIndex).toBeGreaterThan(markIndex)
		expect(sentQueries[credentialDeleteIndex]?.values).toEqual(["user-1"])
	}

	// the workflow starts under the account's id with the key the close deleted, and may start again after a failure
	expect(startSpy.mock.calls[0]?.[0]).toEqual({
		workflow: "closeAccountWorkflow",
		taskQueue: "account-closes",
		workflowId: "account-close-user-1",
		args: [
			{
				userId: "user-1",
				actingUserId: "admin-1",
				deletedLiteLLMVirtualKey: "sk-stored",
				analyticsProperties: expect.any(Object),
			},
		],
		workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
	})
})

// a close requested while another start of the account runs is accepted and starts nothing
test("a close while another start of the account runs starts nothing", async () => {
	// no configured Redis, a lease another start holds, and spies on the key delete and the start
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	spyOn(jobLease, "runWithJobLease").mockResolvedValue(null)
	const deleteLiteLLMKeySpy = spyOn(litellmProxy, "deleteLiteLLMKey").mockResolvedValue(undefined)
	const startSpy = stubAccountCloseStart()
	const sentQueries = stubConnectionPool((sentQuery) =>
		toClosingUserRows(sentQuery, { litellmVirtualKey: "sk-stored" }),
	)

	// the close is accepted, and nothing is marked, canceled, or started
	const closeResponse = await toSignedInApp(usersRoute, "user-1").request("/users/me", { method: "DELETE" })
	expect(closeResponse.status).toBe(202)
	expect(sentQueries.some(isClosingMarkWrite)).toBe(false)
	expect(deleteLiteLLMKeySpy).not.toHaveBeenCalled()
	expect(startSpy).not.toHaveBeenCalled()
})

// an earlier start may have stopped partway, so a close of a closing account runs every step again under its mark
test("a second close runs every step again and starts the same workflow", async () => {
	// no configured Redis, an account already closing, and spies on the key delete and the start
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	const deleteLiteLLMKeySpy = spyOn(litellmProxy, "deleteLiteLLMKey").mockResolvedValue(undefined)
	const startSpy = stubAccountCloseStart()
	const sentQueries = stubConnectionPool((sentQuery) =>
		toClosingUserRows(sentQuery, { litellmVirtualKey: "sk-stored", closingAt: new Date() }),
	)

	// the close is accepted, and its start names the account's workflow id
	const closeResponse = await toSignedInApp(usersRoute, "user-1").request("/users/me", { method: "DELETE" })
	expect(closeResponse.status).toBe(202)
	expect(startSpy).toHaveBeenCalledTimes(1)
	expect(startSpy.mock.calls[0]?.[0]).toMatchObject({ workflowId: "account-close-user-1" })

	// the key and the sessions are deleted again, and the mark is left as it was
	expect(deleteLiteLLMKeySpy).toHaveBeenCalledWith("sk-stored")
	expect(sentQueries.some(({ text }) => text.startsWith('delete from "sessions"'))).toBe(true)
	expect(sentQueries.some(isClosingMarkWrite)).toBe(false)
})

// a second close that fails keeps the mark, because the earlier start's workflow may be running
test("a second close whose subscription cancel fails keeps the closing mark", async () => {
	// no configured Redis, an account already closing, and a subscription cancel that fails
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	spyOn(billing, "cancelUserSubscription").mockRejectedValue(new Error("stripe is down"))
	const startSpy = stubAccountCloseStart()
	const sentQueries = stubConnectionPool((sentQuery) => toClosingUserRows(sentQuery, { closingAt: new Date() }))

	// the close fails, and the mark is neither set nor cleared
	await expect(startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).rejects.toThrow("stripe is down")
	expect(sentQueries.some(isClosingMarkWrite)).toBe(false)
	expect(startSpy).not.toHaveBeenCalled()
})

// a close whose workflow cannot start clears the mark, so the user can sign in and close the account again
test("a close whose workflow cannot start clears the closing mark and fails", async () => {
	// no configured Redis, and a start that fails
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	spyOn(temporalClient, "startWorkflowOnce").mockRejectedValue(new Error("temporal is down"))
	const sentQueries = stubConnectionPool(toClosingUserRows)

	// the close fails, and the mark is set, then cleared
	await expect(startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).rejects.toThrow("temporal is down")
	const closingMarkWrites = sentQueries.filter(isClosingMarkWrite)
	expect(closingMarkWrites).toHaveLength(2)
	expect(closingMarkWrites[0]?.values).not.toContain(null)
	expect(closingMarkWrites[1]?.values).toContain(null)
})

// a LiteLLM key delete that fails clears the mark it was set behind, and the close deletes nothing of the account
test("a close whose key delete fails clears the closing mark and touches no team or credential", async () => {
	// no configured Redis, a user with a LiteLLM key, and a key delete that fails
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	spyOn(litellmProxy, "deleteLiteLLMKey").mockRejectedValue(new Error("litellm is down"))
	const startSpy = stubAccountCloseStart()
	const sentQueries = stubConnectionPool((sentQuery) =>
		toClosingUserRows(sentQuery, { litellmVirtualKey: "sk-stored" }),
	)

	// the close fails, and the mark is set before the key delete, then cleared
	await expect(startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).rejects.toThrow("litellm is down")
	const closingMarkWrites = sentQueries.filter(isClosingMarkWrite)
	expect(closingMarkWrites.map(({ values }) => values.includes(null))).toEqual([false, true])

	// no team is settled, no credential deleted, and no workflow started
	expect(sentQueries.some(({ text }) => text.includes('"team_members"'))).toBe(false)
	expect(sentQueries.some(({ text }) => text.startsWith("delete from"))).toBe(false)
	expect(startSpy).not.toHaveBeenCalled()
})

// a Stripe subscription cancel that fails aborts the close with the account whole: its key kept, its mark cleared
test("a close whose subscription cancel fails keeps the key, clears the closing mark, and deletes nothing", async () => {
	// no configured Redis, a user with a LiteLLM key, and a subscription cancel that fails
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	spyOn(billing, "cancelUserSubscription").mockRejectedValue(new Error("stripe is down"))
	const deleteLiteLLMKeySpy = spyOn(litellmProxy, "deleteLiteLLMKey").mockResolvedValue(undefined)
	const startSpy = stubAccountCloseStart()
	const sentQueries = stubConnectionPool((sentQuery) =>
		toClosingUserRows(sentQuery, { litellmVirtualKey: "sk-stored" }),
	)

	// the close fails, and the mark is set before the cancel, then cleared
	await expect(startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).rejects.toThrow("stripe is down")
	const closingMarkWrites = sentQueries.filter(isClosingMarkWrite)
	expect(closingMarkWrites.map(({ values }) => values.includes(null))).toEqual([false, true])

	// the key stays, no row is deleted, and no workflow starts
	expect(deleteLiteLLMKeySpy).not.toHaveBeenCalled()
	expect(sentQueries.some(({ text }) => text.startsWith("delete from"))).toBe(false)
	expect(startSpy).not.toHaveBeenCalled()
})

// an Apple revoke whose token read fails is reported under auth, and the close still starts
test("a failed Apple revoke is reported and the close goes on", async () => {
	// no configured Redis, an Apple revoke that fails, and spies on the error report and the start
	delete Bun.env.REDIS_URL
	spyOn(sessions, "revokeUserSessions").mockResolvedValue(true)
	spyOn(appleProvider, "revokeAppleTokens").mockRejectedValue(new Error("the accounts read failed"))
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	const startSpy = stubAccountCloseStart()
	stubConnectionPool(toClosingUserRows)

	// the close starts, and the failure is reported under auth for the user
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("started")
	expect(startSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy.mock.calls.map(([, stage, context]) => [stage, context])).toContainEqual([
		"auth",
		{ userId: "user-1" },
	])
})

// a revocation that fails after the close has begun is reported, and the close still starts
test("a second failed revocation is reported and the close goes on", async () => {
	// set a Redis url, make the first revocation succeed and the second fail, and spy on the error report
	Bun.env.REDIS_URL = "redis://localhost:6379"
	spyOn(sessions, "revokeUserSessions").mockResolvedValueOnce(true).mockResolvedValueOnce(false)
	const reportErrorSpy = spyOn(monitoring, "reportError").mockImplementation(() => {})
	stubAccountCloseStart()

	// Postgres holds the user row with no avatar and no litellm key, and nothing else
	stubConnectionPool(toClosingUserRows)

	// the close starts and the report names the user
	expect(await startAccountClose("user-1", "user-1", TEST_ANALYTICS_PROPERTIES)).toBe("started")
	expect(reportErrorSpy).toHaveBeenCalledTimes(1)
	expect(reportErrorSpy.mock.calls[0]?.[2]).toEqual({ userId: "user-1" })
})
