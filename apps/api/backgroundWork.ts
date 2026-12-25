// the work that a request starts and does not wait for, which a deploy waits for before the process exits

import { waitForPendingPurgeRetries } from "@carlnotes/server/edgePurge"

// the work under way
const runningWork = new Set<Promise<void>>()

/**
 * Tracks work that a request started, so a deploy can wait for it. The work reports its own failures.
 */
export function trackBackgroundWork(backgroundWork: Promise<void>): void {
	const trackedWork = backgroundWork.finally(() => runningWork.delete(trackedWork))
	runningWork.add(trackedWork)
}

/**
 * Returns once the work under way and the background retries of edge purges have ended.
 */
export async function waitForBackgroundWork(): Promise<void> {
	await Promise.allSettled([...runningWork, waitForPendingPurgeRetries()])
}
