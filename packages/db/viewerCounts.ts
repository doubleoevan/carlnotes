// the viewers of a topic, a profile, a team, and a Topic Post, a podcast episode's listeners, and a link Topic Post's
// Link Clicks, counted as unique people in one Redis HyperLogLog counter each. a changed counter is listed in a set
// that the scheduled sync takes
import { runWithRedis } from "./redis"

// what a counter counts: a topic, a podcast episode, a user's profile, a team, a Topic Post, or a link Topic Post's
// Link Clicks, and the start of each one's Redis key
const COUNTER_KEY_PREFIXES = {
	topic: "viewers:topic:",
	podcastEpisode: "listeners:podcastEpisode:",
	profile: "viewers:profile:",
	team: "viewers:team:",
	topicPost: "viewers:topicPost:",
	topicPostLinkClick: "linkClicks:topicPost:",
} as const
export type ViewerCountKind = keyof typeof COUNTER_KEY_PREFIXES

// the topic, the podcast episode, the profile's user, the team, or the Topic Post a counter counts
export type ViewerCountRef = { kind: ViewerCountKind; id: string }

// what a rebuilt Redis counts for one ref. its saved counter, and the signed-in people Postgres records as its
// viewers or listeners
export type SavedViewerCounter = { viewerCountRef: ViewerCountRef; counter: Uint8Array }
export type ViewerCountSeed = { viewerCountRef: ViewerCountRef; elements: string[] }

// Limit each Redis deadline to at most fifty counters.
const COUNTERS_PER_BATCH = 50

// how many elements one PFADD sends, so a long list never makes one huge command
const SEED_ELEMENTS_PER_ADD = 500

// the set of topics and podcast episodes whose counter changed since the sync last took it
const CHANGED_REFS_KEY = "viewer-counts:changed"

// set once the sync has merged the saved counters back into Redis. a Redis restart comes back without it
const RESTORED_KEY = "viewer-counts:restored"

// the temporary key a saved counter is written to before it merges into the live counter
const RESTORE_KEY_PREFIX = "viewer-counts:restoring:"

// add the element to the counter, and list the counter's ref as changed if the add changed the counter
const ADD_VIEWER_SCRIPT =
	"if redis.call('PFADD', KEYS[1], ARGV[1]) == 1 then redis.call('SADD', KEYS[2], ARGV[2]) end return 1"

// Bound the live binary counters the worker can hold between a take and its write.
export const VIEWER_COUNT_BATCH_SIZE = 500

/**
 * Counts the element among a topic's viewers or a podcast episode's listeners. A Redis failure loses the count.
 */
export async function addViewer(viewerCountRef: ViewerCountRef, element: string): Promise<void> {
	// the script's two keys, the counter and the changed set, then the element and the ref's member
	const scriptArguments = [toCounterKey(viewerCountRef), CHANGED_REFS_KEY, element, toChangedSetMember(viewerCountRef)]
	await runWithRedis("viewer count add", (client) => client.send("EVAL", [ADD_VIEWER_SCRIPT, "2", ...scriptArguments]))
}

/**
 * Returns the estimated viewers or listeners, 0 if nobody was counted, or null if Redis fails.
 */
export async function readViewerEstimate(viewerCountRef: ViewerCountRef): Promise<number | null> {
	const estimate = await runWithRedis("viewer count read", (client) =>
		client.send("PFCOUNT", [toCounterKey(viewerCountRef)]),
	)
	return typeof estimate === "number" ? estimate : null
}

/**
 * Takes one batch of changed counters, or null if Redis fails.
 */
export async function takeChangedViewerCountRefs(): Promise<ViewerCountRef[] | null> {
	const members = await runWithRedis("viewer count take", (client) =>
		client.send("SPOP", [CHANGED_REFS_KEY, String(VIEWER_COUNT_BATCH_SIZE)]),
	)
	if (!Array.isArray(members)) {
		return null
	}

	// read each member back as its ref, skipping any this module never wrote
	return members.flatMap((member) => {
		const viewerCountRef = typeof member === "string" ? toViewerCountRef(member) : null
		return viewerCountRef ? [viewerCountRef] : []
	})
}

/**
 * Lists the refs as changed again, for a sync that could not save them.
 */
export async function markViewerCountRefsChanged(viewerCountRefs: ViewerCountRef[]): Promise<void> {
	await runWithRedis("viewer count mark", (client) =>
		client.send("SADD", [CHANGED_REFS_KEY, ...viewerCountRefs.map(toChangedSetMember)]),
	)
}

/**
 * Returns the counter as the bytes Redis stores, or null if it has none or Redis fails.
 */
export async function readViewerCounter(viewerCountRef: ViewerCountRef): Promise<Uint8Array | null> {
	return runWithRedis("viewer counter read", (client) => client.getBuffer(toCounterKey(viewerCountRef)))
}

/**
 * Returns whether Redis still holds the saved counters the sync merged back, or null if Redis fails.
 */
export async function hasRestoredViewerCounters(): Promise<boolean | null> {
	const restoredKeyCount = await runWithRedis("viewer count restored read", (client) =>
		client.send("EXISTS", [RESTORED_KEY]),
	)
	return typeof restoredKeyCount === "number" ? restoredKeyCount > 0 : null
}

/**
 * Rebuilds the counters in Redis from Postgres: merges each saved counter into its live counter, keeping what was
 * counted since a restart, adds each signed-in person Postgres records, lists every seeded ref as changed, then marks
 * the counters restored. Adding a person again changes nothing, so a rerun is safe. Returns false if Redis fails
 * partway, so the next sync tries again.
 */
export async function restoreViewerCounters({
	savedCounters,
	viewerCountSeeds,
}: {
	savedCounters: SavedViewerCounter[] | AsyncIterable<SavedViewerCounter>
	viewerCountSeeds: ViewerCountSeed[] | AsyncIterable<ViewerCountSeed[]>
}): Promise<boolean> {
	// Merge complete batches before advancing the Postgres stream.
	const batch: SavedViewerCounter[] = []
	for await (const saved of savedCounters) {
		batch.push(saved)
		// Stop at the first failed batch.
		if (batch.length === COUNTERS_PER_BATCH) {
			if (!(await restoreCounterBatch(batch))) {
				return false
			}
			batch.length = 0
		}
	}
	// Flush the last partial batch before seeding.
	if (batch.length && !(await restoreCounterBatch(batch))) {
		return false
	}

	// add the signed-in people, and stop if Redis fails
	const pages = Array.isArray(viewerCountSeeds) ? [viewerCountSeeds] : viewerCountSeeds
	for await (const page of pages) {
		if (!(await seedViewerCounters(page))) {
			return false
		}
	}

	// mark the counters restored
	return (await runWithRedis("viewer count restored write", (client) => client.set(RESTORED_KEY, "1"))) !== null
}

// Keep each counter's three commands in order and wait for every independent merge.
async function restoreCounterBatch(batch: SavedViewerCounter[]): Promise<boolean> {
	const merged = await runWithRedis("viewer counter restore", async (client) => {
		const results = await Promise.allSettled(
			batch.map(async ({ viewerCountRef, counter }) => {
				// Preserve live views by merging the saved binary sketch into the current one.
				const restoreKey = `${RESTORE_KEY_PREFIX}${toChangedSetMember(viewerCountRef)}`
				const liveKey = toCounterKey(viewerCountRef)
				await client.set(restoreKey, counter)
				await client.send("PFMERGE", [liveKey, liveKey, restoreKey])
				await client.del(restoreKey)
			}),
		)

		// Report a batch failure once and leave the restored marker unset.
		const failure = results.find((result) => result.status === "rejected")
		if (failure) {
			throw failure.reason
		}
		return true
	})
	return merged === true
}

// Bound both the number of independent PFADDs and the total elements sent together.
function* toViewerSeedBatches(seeds: ViewerCountSeed[]): Generator<string[][]> {
	let commands: string[][] = []
	let elementCount = 0
	for (const { viewerCountRef, elements } of seeds) {
		// Split even a single busy Topic across groups when needed.
		const key = toCounterKey(viewerCountRef)
		let start = 0
		while (start < elements.length) {
			const slice = elements.slice(start, start + SEED_ELEMENTS_PER_ADD - elementCount)
			commands.push([key, ...slice])
			start += slice.length
			elementCount += slice.length
			// Flush on either limit.
			if (commands.length === COUNTERS_PER_BATCH || elementCount === SEED_ELEMENTS_PER_ADD) {
				yield commands
				commands = []
				elementCount = 0
			}
		}
	}
	// Keep the final partial group.
	if (commands.length) {
		yield commands
	}
}

// add each seed's elements to its counter a batch at a time, and list each seeded ref as changed
async function seedViewerCounters(viewerCountSeeds: ViewerCountSeed[]): Promise<boolean> {
	// Let Redis pipeline a bounded group before marking anything on this page as changed.
	for (const batch of toViewerSeedBatches(viewerCountSeeds)) {
		const added = await runWithRedis("viewer count seed", (client) =>
			Promise.all(batch.map((args) => client.send("PFADD", args))),
		)
		if (added === null) {
			return false
		}
	}

	// list the seeded refs as changed
	const seededRefs = viewerCountSeeds.filter(({ elements }) => elements.length > 0)
	if (seededRefs.length === 0) {
		return true
	}
	const changedResult = await runWithRedis("viewer count seed mark", (client) =>
		client.send("SADD", [
			CHANGED_REFS_KEY,
			...seededRefs.map(({ viewerCountRef }) => toChangedSetMember(viewerCountRef)),
		]),
	)
	return changedResult !== null
}

// the Redis key of the ref's counter
function toCounterKey(viewerCountRef: ViewerCountRef): string {
	return `${COUNTER_KEY_PREFIXES[viewerCountRef.kind]}${viewerCountRef.id}`
}

/**
 * Returns the ref as a member of the changed set, which also keys a ref in a map.
 */
export function toChangedSetMember(viewerCountRef: ViewerCountRef): string {
	return `${viewerCountRef.kind}:${viewerCountRef.id}`
}

// a changed set member read back as its ref, or null for one this module never wrote
function toViewerCountRef(member: string): ViewerCountRef | null {
	// the kind comes before the first colon, and the id is everything after it
	const [kind, ...idParts] = member.split(":")
	const id = idParts.join(":")
	return kind && isViewerCountKind(kind) && id ? { kind, id } : null
}

// whether a changed set member's first part names something a counter counts
function isViewerCountKind(kind: string): kind is ViewerCountKind {
	return Object.hasOwn(COUNTER_KEY_PREFIXES, kind)
}
