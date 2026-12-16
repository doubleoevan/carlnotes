import { afterEach, expect, test } from "bun:test"
import { readBadgeCache } from "./badgeCache"
import { restoreConnectionPool, stubConnectionPool } from "./connectionPoolStub"
import { restoreRedisClient, stubRedisClient, stubUnreachableRedisClient } from "./redisClientStub"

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
	const warm = () => readBadgeCache("noteBadges", "reader", async () => [version])
	expect(await warm()).toEqual(["before"])

	// A late result for another cache kind also stays under the version it started with.
	const late = readBadgeCache("topicInvites", "reader", () => {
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
	expect(await readBadgeCache("topicInvites", "reader", async () => [])).toEqual([])
})
