// the memory limit of a child process that reads untrusted bytes. a thread ends the process past its limit.
// garbage collection on a timer keeps resident memory near the memory that the read still uses

import { createMemoryCollection } from "@carlnotes/server/memoryCollection"

// how often the growth of resident memory is read, in milliseconds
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
 * Checks resident memory on a timer and collects garbage each time the memory has grown a step.
 */
export function startMemoryCollection(): void {
	setInterval(createMemoryCollection(), COLLECTION_CHECK_INTERVAL_MS)
}
