// the wait for a rate limit slot that every process shares through Redis
import { type TakeRateLimitSlotOptions, takeRateLimitSlot } from "./redisRateLimits"

// the most jitter that one wait gets, so the calls that wait for one slot do not all ask for it at the same moment
const RATE_LIMIT_SLOT_JITTER_MS = 50

type WaitForRateLimitSlotOptions = TakeRateLimitSlotOptions & {
	// how long a call waits before it goes out without the slot. a call with no wait limit waits until it has the slot
	waitLimitMs?: number
	signal?: AbortSignal
}

/**
 * Waits until this call takes the slot, and returns true once it has. Returns false for a call that goes out without
 * the slot, because its wait would pass the wait limit or because Redis cannot be reached.
 */
export async function waitForRateLimitSlot({
	key,
	slotMs,
	waitLimitMs = Number.POSITIVE_INFINITY,
	signal,
}: WaitForRateLimitSlotOptions): Promise<boolean> {
	const waitDeadlineAt = Date.now() + waitLimitMs
	for (;;) {
		// take the slot, or learn how long until it frees. a stopped call takes no slot from the calls that wait
		signal?.throwIfAborted()
		const waitMs = await takeRateLimitSlot({ key, slotMs })
		if (waitMs === null || waitMs === 0 || Date.now() + waitMs > waitDeadlineAt) {
			return waitMs === 0
		}
		await Bun.sleep(waitMs + Math.random() * RATE_LIMIT_SLOT_JITTER_MS)
	}
}
