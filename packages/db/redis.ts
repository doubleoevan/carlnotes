// the app's Redis store on one command connection. a failed operation returns null instead of throwing an error

import { withTimeLimit } from "@carlnotes/contracts/time"
import { clearMemoryRateLimitWindows } from "./memoryRateLimitWindows"
import { countCacheRead } from "./queryTracing"
import {
	countError,
	ensureConnected,
	type RedisConnection,
	type RedisConnectionClient,
	readAndResetErrorCount,
	replaceRedisClientBuilder,
	scheduleReconnect,
	stopConnection,
	toConnection,
} from "./redisConnection"
import { forgetRedisSubscriptions } from "./redisSubscriptions"

// how long one command may take before the store gives up on it and counts a failure
const COMMAND_TIMEOUT_MS = 2000

// how many commands in a row may miss the deadline before the store replaces the client, which rejects every command
// still queued on the stalled client and starts the reconnect backoff
const COMMAND_TIMEOUTS_BEFORE_RECONNECT = 3

// the deadline misses in a row so far
let consecutiveCommandTimeoutCount = 0

// whether the command connection is up, and the minute's cache hits, cache misses, and failed operations
export type RedisGauges = { isConnected: boolean; cacheHitCount: number; cacheMissCount: number; errorCount: number }

// the error that a command missing its deadline rejects with
class CommandTimeoutError extends Error {
	constructor(operationName: string) {
		super(`redis ${operationName} took over ${COMMAND_TIMEOUT_MS} ms`)
		this.name = "CommandTimeoutError"
	}
}

// the command connection, built on first use so importing this module never opens a connection
let commandConnection: RedisConnection | null = null

// the minute's cache counts
const minuteGauges = { cacheHitCount: 0, cacheMissCount: 0 }

// a cached read's key, how long a loaded value is stored, how to load the value, and whether a loaded value is stored.
// every loaded value is stored unless isStorable says otherwise
export type CacheJsonOptions<Value> = {
	version?: string
	key: string
	ttlMs: number | ((value: Value) => number)
	load: () => Promise<Value>
	isStorable?: (loadedValue: Value) => boolean
}

// a JSON value to write under a key for the time to live
export type SaveRedisJsonOptions = { key: string; value: unknown; ttlMs: number }
export type ReplaceRedisJsonOptions = SaveRedisJsonOptions

// one message to publish on one channel
export type PublishToChannelOptions = { channel: string; channelMessage: string }

/**
 * Runs one operation on the command connection and returns its result, or null on any failure.
 */
export async function runWithRedis<Result>(
	operationName: string,
	runOperation: (client: RedisConnectionClient) => Promise<Result>,
): Promise<Result | null> {
	// return null if the command connection is down. the failed connection attempt or the closed client already counted the error
	const connection = toCommandConnection()
	if (!(await ensureConnected(connection))) {
		return null
	}

	// run the operation under the command deadline, and clear the deadline misses on a reply
	const commandClient = connection.client
	try {
		const operationResult = await withTimeLimit({
			work: runOperation(commandClient),
			timeLimitMs: COMMAND_TIMEOUT_MS,
			toError: () => new CommandTimeoutError(operationName),
		})
		consecutiveCommandTimeoutCount = 0
		return operationResult
	} catch (error) {
		// count a thrown error, and a missed deadline against the client it ran on if that client is still the current one
		countError(operationName, error)
		if (error instanceof CommandTimeoutError && connection.client === commandClient) {
			countCommandTimeout(connection)
		}
		return null
	}
}

// count a missed deadline, and replace the client once enough commands in a row have missed it.
// closing the stalled client rejects every command still queued on it
function countCommandTimeout(connection: RedisConnection): void {
	consecutiveCommandTimeoutCount++
	if (consecutiveCommandTimeoutCount < COMMAND_TIMEOUTS_BEFORE_RECONNECT) {
		return
	}

	// start over on a fresh client after the backoff
	consecutiveCommandTimeoutCount = 0
	scheduleReconnect(connection)
}

// the loads that this process is running by key, which concurrent callers of one key share
const runningLoadByKey = new Map<string, Promise<unknown>>()

/**
 * Returns the JSON value stored under a key, or loads the value on a miss and stores the value for the time to live,
 * unless isStorable rejects it. A failed read loads the value and stores nothing.
 * Concurrent callers of one key in this process share one load.
 */
export async function cacheJson<Value>({
	key,
	version,
	ttlMs,
	load,
	isStorable,
}: CacheJsonOptions<Value>): Promise<Value> {
	// read the stored value and load without storing if the read fails or the value does not parse
	const cacheRead = await runWithRedis("get", async (client) => {
		const storedJson = await client.get(key)
		if (storedJson === null) {
			return { isStored: false }
		}
		// check the stored version when requested
		const stored = JSON.parse(storedJson)
		if (version !== undefined) {
			return { isStored: stored?.__cacheVersion === version, storedValue: stored?.value as Value }
		}
		return { isStored: true, storedValue: stored as Value }
	})
	// share a load when the cache is unavailable
	const loadKey = version === undefined ? key : JSON.stringify([key, version])
	if (cacheRead === null) {
		return loadOnce(loadKey, load)
	}

	// count a stored value as a hit, for the minute and for the request, and return the stored value
	if (cacheRead.isStored) {
		minuteGauges.cacheHitCount++
		countCacheRead({ isHit: true, key })
		return cacheRead.storedValue as Value
	}

	// count a miss for the minute and for the request
	minuteGauges.cacheMissCount++
	countCacheRead({ isHit: false, key })

	// load and store a storable value for the time to live
	return loadOnce(loadKey, async () => {
		const loadedValue = await load()
		const lifetime = typeof ttlMs === "function" ? ttlMs(loadedValue) : ttlMs
		if (lifetime > 0 && (!isStorable || isStorable(loadedValue))) {
			await saveRedisJson({
				key,
				value: version === undefined ? loadedValue : { __cacheVersion: version, value: loadedValue },
				ttlMs: lifetime,
			})
		}
		return loadedValue
	})
}

/** Pipeline existence checks without loading the values. A failed check leaves the batch for a retry. */
export async function existingRedisKeys(keys: string[]): Promise<Set<string> | null> {
	if (!keys.length) {
		return new Set()
	}
	const results = await runWithRedis("exists", (client) => Promise.all(keys.map((key) => client.send("EXISTS", [key]))))
	return results ? new Set(keys.filter((_, index) => results[index] === 1)) : null
}

/**
 * Returns the JSON value stored under each key, read in one call. A key that holds none has no entry, and a failed read
 * returns none.
 */
export async function readRedisJsonBatch<Value>(keys: string[]): Promise<Map<string, Value>> {
	if (keys.length === 0) {
		return new Map()
	}

	// pair each key with its stored value, leaving out the keys that hold none
	const storedJsonTexts = (await runWithRedis("mget", (client) => client.mget(...keys))) ?? []
	const storedValueByKey = new Map<string, Value>()
	for (const [i, key] of keys.entries()) {
		const storedJsonText = storedJsonTexts[i]
		if (typeof storedJsonText !== "string") {
			continue
		}

		// a value that does not parse counts as missing, and the other keys keep theirs
		try {
			storedValueByKey.set(key, JSON.parse(storedJsonText) as Value)
		} catch (error) {
			countError("mget", error)
		}
	}
	return storedValueByKey
}

// Limit concurrent commands on the shared connection while keeping each key's expiry.
const CACHE_WRITE_BATCH_SIZE = 50

// the ids to read, the key of each one, the time to live, and the one load of every id that Redis does not hold
type CacheJsonBatchOptions<Value> = {
	ids: string[]
	toKey: (id: string) => string
	ttlMs: number
	loadMissing: (missingIds: string[]) => Promise<Map<string, Value>>
}

/**
 * Returns the JSON values stored for many ids, read in one call, and loads the ids Redis does not hold together,
 * storing each loaded value for the time to live. An id that neither holds has no entry, and a failed read loads every
 * id.
 */
export async function cacheJsonBatch<Value>({
	ids,
	toKey,
	ttlMs,
	loadMissing,
}: CacheJsonBatchOptions<Value>): Promise<Map<string, Value>> {
	if (ids.length === 0) {
		return new Map()
	}

	// read the stored values
	const storedValueByKey = await readRedisJsonBatch<Value>(ids.map(toKey))
	const valueById = new Map<string, Value>()
	const missingIds: string[] = []

	// keep each stored value, and list each id without one
	for (const id of ids) {
		const storedValue = storedValueByKey.get(toKey(id))
		if (storedValue === undefined) {
			missingIds.push(id)
		} else {
			valueById.set(id, storedValue)
		}
	}

	// load the missing ids together, and store each loaded value
	if (missingIds.length > 0) {
		const loadedValueById = await loadMissing(missingIds)
		const loadedEntries = [...loadedValueById]
		for (let start = 0; start < loadedEntries.length; start += CACHE_WRITE_BATCH_SIZE) {
			const batch = loadedEntries.slice(start, start + CACHE_WRITE_BATCH_SIZE)
			await Promise.all(batch.map(([id, value]) => saveRedisJson({ key: toKey(id), value, ttlMs })))
		}

		// add the loaded values to the stored ones
		for (const [id, value] of loadedValueById) {
			valueById.set(id, value)
		}
	}
	return valueById
}

// run a key's load, or join the load that this process is already running for the key
function loadOnce<Value>(key: string, load: () => Promise<Value>): Promise<Value> {
	// join the running load
	const runningLoad = runningLoadByKey.get(key) as Promise<Value> | undefined
	if (runningLoad) {
		return runningLoad
	}

	// start a load that the next callers join until it settles
	const startedLoad = load().finally(() => runningLoadByKey.delete(key))
	runningLoadByKey.set(key, startedLoad)
	return startedLoad
}

/**
 * Returns the JSON value stored under a key, or null if the key is missing, the value does not parse, or the read fails.
 */
export async function readRedisJson<Value>(key: string): Promise<Value | null> {
	// read and parse inside runWithRedis, so a value that does not parse returns null like any failure
	return runWithRedis("get", async (client) => {
		const storedJson = await client.get(key)
		return storedJson === null ? null : (JSON.parse(storedJson) as Value)
	})
}

/**
 * Stores a JSON value under a key for the time to live.
 */
export async function saveRedisJson({ key, value, ttlMs }: SaveRedisJsonOptions): Promise<void> {
	await runWithRedis("set", (client) => client.set(key, JSON.stringify(value), "PX", ttlMs))
}

/**
 * Stores a JSON value under a key for the time to live and writes nothing if the key holds a value.
 */
export async function saveRedisJsonIfAbsent({ key, value, ttlMs }: SaveRedisJsonOptions): Promise<void> {
	await runWithRedis("set", (client) => client.set(key, JSON.stringify(value), "PX", String(ttlMs), "NX"))
}

/**
 * Replaces the JSON value stored under a key for the time to live and writes nothing if the key is gone.
 */
export async function replaceRedisJson({ key, value, ttlMs }: ReplaceRedisJsonOptions): Promise<void> {
	await runWithRedis("set", (client) => client.set(key, JSON.stringify(value), "PX", String(ttlMs), "XX"))
}

/**
 * Deletes one or more keys in one command and returns how many existed, or null if the delete failed.
 */
export async function deleteRedisKeys(...keys: string[]): Promise<number | null> {
	// a delete with no keys has nothing to send
	if (keys.length === 0) {
		return 0
	}
	return runWithRedis("del", (client) => client.del(...keys))
}

/**
 * Publishes one message on a channel and returns whether Redis accepted the message.
 */
export async function publishToChannel({ channel, channelMessage }: PublishToChannelOptions): Promise<boolean> {
	const receiverCount = await runWithRedis("publish", (client) => client.publish(channel, channelMessage))
	return receiverCount !== null
}

/**
 * Returns the minute's counts and whether the command connection is up, then resets the counts.
 */
export function readAndResetRedisGauges(): RedisGauges {
	// read the counts, then zero the counts for the next minute
	const redisGauges = {
		isConnected: commandConnection?.client.connected ?? false,
		...minuteGauges,
		errorCount: readAndResetErrorCount(),
	}
	Object.assign(minuteGauges, { cacheHitCount: 0, cacheMissCount: 0 })
	return redisGauges
}

/**
 * Replaces how the store builds its clients, and stops and forgets the connections, the channel handlers, the reconnect
 * listeners, the counts, and the memory rate limit windows.
 */
export function setRedisClientBuilder(nextBuildRedisClient: () => RedisConnectionClient): void {
	// stop the old connections, so a reconnect they were waiting on never builds a client from the new builder
	if (commandConnection) {
		stopConnection(commandConnection)
	}
	forgetRedisSubscriptions()

	// use the new builder on the next command
	replaceRedisClientBuilder(nextBuildRedisClient)
	commandConnection = null

	// forget the counts, the deadline misses, and the memory windows
	readAndResetRedisGauges()
	consecutiveCommandTimeoutCount = 0
	clearMemoryRateLimitWindows()
}

// the command connection, built on first use
function toCommandConnection(): RedisConnection {
	commandConnection ??= toConnection(async () => {})
	return commandConnection
}
