// pace the requests to a registry that limits how often a client asks. the limit counts across every worker process
import type { TakeRateLimitSlotOptions } from "@carlnotes/db/redisRateLimits"
import { waitForRateLimitSlot } from "@carlnotes/db/waitForRateLimitSlot"

type RegistryRequestPace = {
	// waits for the request's turn
	waitForRequestTurn: (signal?: AbortSignal) => Promise<void>
	// without Redis, keeps a full interval between the end of a read and the next request
	delayNextRequest: () => void
	clearRequestPace: () => void
}

/**
 * Creates the pace of one registry's requests. Each request takes a slot that every process shares, because each
 * replica of the worker can read packages at the same time.
 */
export function createRegistryRequestPace({ key: slotKey, slotMs }: TakeRateLimitSlotOptions): RegistryRequestPace {
	// the timer that paces this process's requests while Redis cannot be reached: the earliest time for the next request,
	// on the clock of performance.now, and whether the last try for the shared slot found no Redis
	let nextRequestTimeMs = 0
	let isTimerPacingRequests = false
	return {
		waitForRequestTurn: async (signal) => {
			let hasRequestTurn = false
			while (!hasRequestTurn) {
				// wait for the timer before asking for the slot, because a request without Redis left the shared slot free
				if (isTimerPacingRequests) {
					await Bun.sleep(Math.max(0, nextRequestTimeMs - performance.now()))
				}

				// send a request that has the slot now. without Redis, wait again if another request of this process went out
				// in the meantime
				const isSlotTaken = await waitForRateLimitSlot({ key: slotKey, slotMs, signal })
				isTimerPacingRequests = !isSlotTaken
				hasRequestTurn = isSlotTaken || performance.now() >= nextRequestTimeMs
			}

			// set the timer for the next request, which may find no Redis
			nextRequestTimeMs = performance.now() + slotMs
			signal?.throwIfAborted()
		},
		delayNextRequest: () => {
			if (isTimerPacingRequests) {
				nextRequestTimeMs = performance.now() + slotMs
			}
		},
		clearRequestPace: () => {
			nextRequestTimeMs = 0
			isTimerPacingRequests = false
		},
	}
}
