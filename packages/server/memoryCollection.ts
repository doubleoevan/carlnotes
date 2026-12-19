// collection of what a long read or write let go of. resident memory stays near what the work holds.
// a large heap collects late on its own. a loop that never waits gives no timer a turn

// how far resident memory may grow past the last collection before what the work let go of is collected
const COLLECTION_STEP_BYTES = 32 * 1024 * 1024

/**
 * Returns a check that collects what the work let go of if resident memory has grown a step since the last collection.
 */
export function createMemoryCollection(): () => void {
	// the resident memory that the next collection starts at
	let nextCollectionResidentBytes = process.memoryUsage.rss() + COLLECTION_STEP_BYTES
	return () => {
		if (process.memoryUsage.rss() > nextCollectionResidentBytes) {
			Bun.gc(true)
			nextCollectionResidentBytes = process.memoryUsage.rss() + COLLECTION_STEP_BYTES
		}
	}
}
