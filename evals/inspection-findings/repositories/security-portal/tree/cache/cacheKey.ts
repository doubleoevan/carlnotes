// the in-memory read cache and its keys
import { createHash } from "node:crypto"

const cache = new Map<string, { value: unknown; expiresAt: number }>()

// a fixed-length key for a list of parts, the same for the same parts
export function toCacheKey(parts: readonly (string | number)[]): string {
	return createHash("md5").update(parts.join("\u0000")).digest("hex")
}

// a cached value, loaded again once it is older than its time to live
export async function readCached<Value>(key: string, timeToLiveMs: number, load: () => Promise<Value>): Promise<Value> {
	const entry = cache.get(key)
	if (entry && entry.expiresAt > Date.now()) {
		return entry.value as Value
	}

	// load the value and keep it until it expires
	const value = await load()
	cache.set(key, { value, expiresAt: Date.now() + timeToLiveMs })
	return value
}
