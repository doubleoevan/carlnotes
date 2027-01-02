import { toChunks } from "@carlnotes/contracts/arrays"
import { runWithRedis } from "./redis"

// Expire temporary keys when a worker stops mid-count.
export const TEMPORARY_KEY_SECONDS = 600
const SKETCH_CHUNK_SIZE = 100
const MERGE_KEY_PREFIX = "daily-counts:merging:"

/** Count distinct viewers in each group, preserving empty groups and the caller's order. */
export async function countSketchGroups(
	sketches: Uint8Array[],
	sketchIndexGroups: number[][],
): Promise<number[] | null> {
	if (!sketches.length) {
		return sketchIndexGroups.map(() => 0)
	}

	// Share one copy of each sketch across the groups.
	const prefix = `daily-counts:counting:${crypto.randomUUID()}:`
	const countKeys = sketches.map((_, index) => prefix + index)
	const temporaryKeys = [...countKeys]
	const counts = await writeAndCountSketches(sketches, sketchIndexGroups, countKeys, temporaryKeys)

	// Drop the union and counting keys even after a failed merge.
	let cleaned = true
	for (const keys of toChunks(temporaryKeys, SKETCH_CHUNK_SIZE)) {
		const deleted = await runWithRedis("daily count sketch delete", (client) => client.del(...keys))
		if (deleted === null) {
			cleaned = false
		}
	}
	// Report Redis failures even if only cleanup failed.
	return cleaned ? counts : null
}

async function writeAndCountSketches(
	sketches: Uint8Array[],
	groups: number[][],
	countKeys: string[],
	temporaryKeys: string[],
): Promise<number[] | null> {
	// Write at most one chunk per deadline.
	const entries = sketches.map((sketch, index) => ({ key: countKeys[index] ?? "", sketch }))
	for (const chunk of toChunks(entries, SKETCH_CHUNK_SIZE)) {
		const written = await runWithRedis("daily count sketch write", (client) =>
			Promise.all(chunk.map(({ key, sketch }) => client.set(key, sketch, "EX", String(TEMPORARY_KEY_SECONDS)))),
		)
		if (!written?.every(Boolean)) {
			return null
		}
	}

	// Keep small groups on PFCOUNT and merge large ones before counting.
	const counts: number[] = []
	for (const chunk of toChunks(groups, SKETCH_CHUNK_SIZE)) {
		const keyGroups: string[][] = []
		for (const group of chunk) {
			// Use a single count for groups small enough to read directly.
			const keys = group.map((index) => countKeys[index] ?? "")
			if (keys.length <= SKETCH_CHUNK_SIZE) {
				keyGroups.push(keys)
				continue
			}

			// Count the union only once, even when callers reuse a sketch.
			const unionKey = `${MERGE_KEY_PREFIX}${crypto.randomUUID()}`
			temporaryKeys.push(unionKey)
			if (!(await mergeSketchKeys(unionKey, keys))) {
				return null
			}
			keyGroups.push([unionKey])
		}

		// Request only nonempty counts from Redis.
		const replies = await runWithRedis("daily count sketch count", (client) =>
			Promise.all(keyGroups.map((keys) => (keys.length ? client.send("PFCOUNT", keys) : 0))),
		)
		// Keep group order when appending the replies.
		if (!replies) {
			return null
		}
		counts.push(...replies.map(Number))
	}
	return counts
}

async function mergeSketchKeys(unionKey: string, keys: string[]): Promise<boolean> {
	// PFMERGE includes the existing destination. Give each chunk a fresh deadline.
	for (const sources of toChunks(keys, SKETCH_CHUNK_SIZE)) {
		const merged = await runWithRedis("daily count sketch union", (client) =>
			Promise.all([
				client.send("PFMERGE", [unionKey, ...sources]),
				client.send("EXPIRE", [unionKey, String(TEMPORARY_KEY_SECONDS)]),
			]),
		)
		// Stop if either command failed or the union was already evicted.
		if (!merged?.[0] || !merged[1]) {
			return false
		}
	}
	return true
}

// Collapse one batch into one HyperLogLog for the summary. Adding per-page estimates would count returning visitors twice.
export async function mergeUniqueViewerCounters(uniqueViewerCounters: Uint8Array[]): Promise<Uint8Array | null> {
	if (uniqueViewerCounters.length < 2) {
		return uniqueViewerCounters[0] ?? null
	}
	// Merge each batch with the previous union under a separate timeout.
	let merged: Uint8Array | null = null
	for (const chunk of toChunks(uniqueViewerCounters, SKETCH_CHUNK_SIZE - 1)) {
		merged = await mergeViewerCounterChunk(merged ? [merged, ...chunk] : chunk)
	}
	return merged
}

async function mergeViewerCounterChunk(uniqueViewerCounters: Uint8Array[]): Promise<Uint8Array> {
	const prefix = `${MERGE_KEY_PREFIX}${crypto.randomUUID()}:`
	const result = await runWithRedis("dashboard sketch union", async (client) => {
		const target = `${prefix}union`
		const keys = uniqueViewerCounters.map((_, index) => prefix + index)
		try {
			await Promise.all(
				uniqueViewerCounters.map((counter, index) =>
					client.set(prefix + index, counter, "EX", String(TEMPORARY_KEY_SECONDS)),
				),
			)
			// merge and expire the temporary count
			await client.send("PFMERGE", [target, ...keys])
			await client.send("EXPIRE", [target, String(TEMPORARY_KEY_SECONDS)])
			return await client.getBuffer(target)
		} finally {
			// remove the temporary keys
			await client.del(target, ...keys)
		}
	})
	// reject a missing merge result
	if (!result) {
		throw new Error("Could not merge Dashboard visitors")
	}
	return result
}
