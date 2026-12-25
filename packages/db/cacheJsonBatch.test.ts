// batch cache tests over a stubbed Redis client: the ids Redis holds are read, and the rest are loaded together
import { afterEach, expect, test } from "bun:test"
import { cacheJsonBatch } from "./redis"
import { restoreRedisClient, stubRedisClient } from "./redisClientStub"

// the real client comes back after each test
afterEach(restoreRedisClient)

test("a batch loads the ids that Redis does not hold together, and stores what it loaded", async () => {
	stubRedisClient()

	// each load doubles the ids it is given, and finds nothing for the id none
	const loadedIds: string[][] = []
	const readBatch = (ids: string[]): Promise<Map<string, string>> =>
		cacheJsonBatch({
			ids,
			toKey: (id) => `batch:${id}`,
			ttlMs: 60_000,
			loadMissing: async (missingIds) => {
				loadedIds.push(missingIds)
				return new Map(missingIds.filter((id) => id !== "none").map((id) => [id, id + id]))
			},
		})

	// the second read loads only the new id and the one that was never found, and an empty batch loads nothing
	expect(await readBatch(["a", "none"])).toEqual(new Map([["a", "aa"]]))
	expect(await readBatch(["a", "b", "none"])).toEqual(
		new Map([
			["a", "aa"],
			["b", "bb"],
		]),
	)
	expect(await readBatch([])).toEqual(new Map())
	expect(loadedIds).toEqual([
		["a", "none"],
		["b", "none"],
	])
})
