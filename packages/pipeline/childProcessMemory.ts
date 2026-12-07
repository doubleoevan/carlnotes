// the memory limit of a child process that reads untrusted bytes: a thread that ends the process past its limit, and
// collection of what the read let go of, so the memory the thread reads stays near what the read holds

// how far resident memory may grow past the last collection before what the read let go of is collected, and how
// often its growth is read, in milliseconds
const COLLECTION_STEP_BYTES = 32 * 1024 * 1024
const COLLECTION_CHECK_INTERVAL_MS = 50

/**
 * Starts the thread that ends this process once its resident memory passes the limit, and resolves once the thread has
 * read the memory for the first time. A thread that fails to start rejects, so nothing is read unwatched.
 */
export function startMemoryWatchdog(memoryLimitBytes: number): Promise<void> {
	const memoryWatchdog = new Worker(new URL("./childProcessMemoryWatchdog.ts", import.meta.url).href)
	return new Promise((resolve, reject) => {
		memoryWatchdog.onmessage = () => resolve()
		memoryWatchdog.onerror = (event) => reject(new Error(`the memory watchdog failed: ${event.message}`))
		memoryWatchdog.postMessage(memoryLimitBytes)
	})
}

/**
 * Collects what the read let go of each time resident memory has grown a step.
 */
export function startMemoryCollection(): void {
	// the resident memory the next collection starts at
	let collectionBytes = process.memoryUsage.rss() + COLLECTION_STEP_BYTES
	setInterval(() => {
		if (process.memoryUsage.rss() > collectionBytes) {
			Bun.gc(true)
			collectionBytes = process.memoryUsage.rss() + COLLECTION_STEP_BYTES
		}
	}, COLLECTION_CHECK_INTERVAL_MS)
}
