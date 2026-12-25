// session tests over spied Redis reads and writes: refreshing the users row in each stored session,
// revoking a user's sessions, and caching a missing session
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { HOUR_MS } from "@carlnotes/contracts/time"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import * as redis from "./redis"
import { restoreRedisClient, stubRedisClient } from "./redisClientStub"
import { cacheSession, deleteExpiredSessions, refreshSessionUser, revokeUserSessions } from "./sessions"

// a session expiry an hour from now, and the users row before and after a rename
const SESSION_EXPIRES_AT = new Date(Date.now() + HOUR_MS)
const OLD_USER_ROW = { id: "user-1", username: "old-name" }
const NEW_USER_ROW = { id: "user-1", username: "new-name" }

// what Redis holds under each key for a test
function stubRedisKeys(keys: Record<string, unknown>): void {
	const readStubbedKey = async (key: string): Promise<unknown> => keys[key] ?? null
	spyOn(redis, "readRedisJson").mockImplementation(readStubbedKey as typeof redis.readRedisJson)
}

// the session tokens that Postgres holds for a test, one row each
function stubSessionTokens(sessionTokens: string[]): ReturnType<typeof stubConnectionPool> {
	return stubConnectionPool(() => sessionTokens.map((sessionToken) => [sessionToken]))
}

// the connection pool's own query, put back after each test along with the spied Redis functions
afterEach(() => {
	restoreConnectionPool()
	restoreRedisClient()
	mock.restore()
})

// a user refresh rewrites each stored session with the fresh users row and keeps the session's expiry
test("refreshSessionUser replaces each stored session with the fresh users row", async () => {
	// Postgres holds two tokens. Redis holds only the first, and no active-sessions list
	const sentQueries = stubSessionTokens(["token-a", "token-b"])
	const storedValueByKey = stubRedisClient()
	const session = { token: "token-a", expiresAt: SESSION_EXPIRES_AT.toISOString() }
	storedValueByKey.set("token-a", JSON.stringify({ session, user: OLD_USER_ROW }))
	const replaceRedisJsonSpy = spyOn(redis, "replaceRedisJson").mockResolvedValue(undefined)
	await refreshSessionUser("user-1", async () => NEW_USER_ROW)

	// one query, which leaves out the expired sessions
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toContain('"sessions"."expires_at" > $2')

	// one replace under the stored token, with the new users row and a time to live of nearly an hour
	expect(replaceRedisJsonSpy).toHaveBeenCalledTimes(1)
	const [replaceRedisJsonOptions] = replaceRedisJsonSpy.mock.calls[0] as [redis.ReplaceRedisJsonOptions]
	expect(replaceRedisJsonOptions.key).toBe("token-a")
	expect((replaceRedisJsonOptions.value as { user: unknown }).user).toEqual(NEW_USER_ROW)
	expect(replaceRedisJsonOptions.ttlMs).toBeGreaterThan(59 * 60 * 1000)
})

// a revocation deletes the active-sessions list and every token that Postgres holds for the user, in one command
test("revokeUserSessions deletes the active-sessions list and every token that Postgres holds", async () => {
	// Postgres holds two tokens, and a fake Redis client records each key that the revocation deletes
	stubSessionTokens(["token-a", "token-b"])
	const deletedKeys: string[] = []
	const fakeRedisClient = { del: async (...keys: string[]) => deletedKeys.push(...keys) }
	spyOn(redis, "runWithRedis").mockImplementation((async (_operationName, runOperation) =>
		runOperation(fakeRedisClient as never)) as typeof redis.runWithRedis)

	// the mark that the user's sessions are revoked is written before the delete
	const saveRedisJsonSpy = spyOn(redis, "saveRedisJson").mockImplementation(async () => {
		expect(deletedKeys).toEqual([])
	})

	// both tokens and the list are deleted, and the revocation returns true
	expect(await revokeUserSessions("user-1")).toBe(true)
	expect(deletedKeys).toEqual(["token-a", "token-b", "active-sessions-user-1"])
	expect(saveRedisJsonSpy.mock.calls.map(([{ key, value }]) => [key, value])).toEqual([
		["sessions-revoked-user-1", true],
	])
})

// a revocation returns false while Redis is unreachable
test("revokeUserSessions returns false while Redis is unreachable", async () => {
	stubSessionTokens([])
	spyOn(redis, "saveRedisJson").mockResolvedValue(undefined)
	spyOn(redis, "runWithRedis").mockResolvedValue(null)
	expect(await revokeUserSessions("user-1")).toBe(false)
})

// a session missing from Redis is stored with the users row, and the session's token is added to the active-sessions list
test("cacheSession stores a missing session and lists its token", async () => {
	stubRedisKeys({})
	const saveRedisJsonSpy = spyOn(redis, "saveRedisJson").mockResolvedValue(undefined)
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(0)
	const session = { token: "token-a", userId: "user-1", expiresAt: SESSION_EXPIRES_AT }
	await cacheSession(session, async () => NEW_USER_ROW)

	// the session's entry, then an active-sessions list that holds only the session's token
	expect(saveRedisJsonSpy).toHaveBeenCalledTimes(2)
	const [sessionSaveOptions] = saveRedisJsonSpy.mock.calls[0] as [redis.SaveRedisJsonOptions]
	const [activeSessionsSaveOptions] = saveRedisJsonSpy.mock.calls[1] as [redis.SaveRedisJsonOptions]
	expect(sessionSaveOptions.key).toBe("token-a")
	expect(sessionSaveOptions.value).toEqual({ session, user: NEW_USER_ROW })
	expect(activeSessionsSaveOptions.key).toBe("active-sessions-user-1")
	expect(activeSessionsSaveOptions.value).toEqual([{ token: "token-a", expiresAt: SESSION_EXPIRES_AT.getTime() }])

	// no revocation marked the user's sessions, so both stay stored
	expect(deleteRedisKeysSpy).not.toHaveBeenCalled()
})

// a revocation that ran while the session was cached leaves its mark, and the session deletes what it stored
test("cacheSession deletes the session it stored if the user's sessions are marked as revoked", async () => {
	stubRedisKeys({ "sessions-revoked-user-1": true })
	const saveRedisJsonSpy = spyOn(redis, "saveRedisJson").mockResolvedValue(undefined)
	const deleteRedisKeysSpy = spyOn(redis, "deleteRedisKeys").mockResolvedValue(2)
	await cacheSession({ token: "token-a", userId: "user-1", expiresAt: SESSION_EXPIRES_AT }, async () => NEW_USER_ROW)

	// the session's entry and the list are deleted once both are written
	expect(saveRedisJsonSpy).toHaveBeenCalledTimes(2)
	expect(deleteRedisKeysSpy.mock.calls).toEqual([["token-a", "active-sessions-user-1"]])
})

// a session that Redis already holds is left alone
test("cacheSession leaves a stored session alone", async () => {
	stubRedisKeys({ "token-a": { session: {}, user: OLD_USER_ROW } })
	const saveRedisJsonSpy = spyOn(redis, "saveRedisJson").mockResolvedValue(undefined)
	await cacheSession({ token: "token-a", userId: "user-1", expiresAt: SESSION_EXPIRES_AT }, async () => NEW_USER_ROW)
	expect(saveRedisJsonSpy).not.toHaveBeenCalled()
})

test("expired sessions are deleted one batch at a time, oldest first", async () => {
	const sentQueries = stubConnectionPool(() => [])
	const now = new Date("2026-11-01T00:00:00.000Z")
	await deleteExpiredSessions(now)

	// one delete, of the rows a limited read of the expired sessions names
	expect(sentQueries).toHaveLength(1)
	expect(sentQueries[0]?.text).toMatch(
		/^delete from "sessions" where "sessions"\."id" in \(select "id" from "sessions"/,
	)
	expect(sentQueries[0]?.text).toMatch(/"expires_at" < \$1 order by "sessions"\."expires_at" asc limit \$2\)/)
	expect(sentQueries[0]?.values[0]).toBe(now.toISOString())
})
