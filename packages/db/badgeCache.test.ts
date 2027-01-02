import { afterEach, expect, test } from "bun:test"
import { readBadgeCache, readBadgeVersion } from "./badgeCache"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "./redisClientStub"

test("include only active Team versions and keep the cache key stable across row order", async () => {
	// Vary both the order and one Team version.
	const rows = [
		["team:coffee", "first"],
		["user:reader", "account"],
	]
	const queries = stubConnectionPool(() => rows.slice())
	const first = await readBadgeVersion("reader")
	rows.reverse()
	expect(await readBadgeVersion("reader")).toBe(first)
	rows[1] = ["team:coffee", "second"]
	expect(await readBadgeVersion("reader")).not.toBe(first)
	// Keep the membership predicate inside the one read.
	expect(queries).toHaveLength(3)
	expect(queries[0]?.text).toContain('"team_members"."is_active"')
	expect(queries[0]?.values).toContain("reader")
})

afterEach(() => {
	restoreRedisClient()
	restoreConnectionPool()
})

test("a revoke during an outage leaves the old Redis value unreachable on the next read", async () => {
	let version = "before"
	stubConnectionPool(() => [["user:reader", version]])
	const stored = stubRedisClient()
	const pending = Promise.withResolvers<string[]>()
	const started = Promise.withResolvers<void>()
	const warm = () => readBadgeCache("noteBadgePage", "reader", async () => [version])
	expect(await warm()).toEqual(["before"])

	// A late result for another cache kind also stays under the version it started with.
	const late = readBadgeCache("topicInvitePage", "reader", () => {
		started.resolve()
		return pending.promise
	})
	// change the version during a cache outage
	await started.promise
	stubUnreachableRedisClient()
	version = "revoked"
	expect(await warm()).toEqual(["revoked"])
	// finish the earlier read after recovery
	stubRedisClient(stored)
	pending.resolve(["before"])
	await late
	// check the current cached value
	expect(await warm()).toEqual(["revoked"])
	expect(await readBadgeCache("topicInvitePage", "reader", async () => [])).toEqual([])
})
