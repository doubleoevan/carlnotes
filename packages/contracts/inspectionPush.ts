import { DAY_MS } from "./time"

// The first push bounds a burst. Never let one Topic start more than once a day from pushes.
type PushWindow = { firstPushAt: Date | null; latestPushAt: Date | null; lastPushInspectionAt: Date | null }
export function isInspectionPushDue(pushWindow: PushWindow, now: Date): boolean {
	const pushDueAt = toInspectionPushDueAt(pushWindow)
	return pushDueAt !== null && now.getTime() >= pushDueAt.getTime()
}

/**
 * Returns when a Topic's pending push is due for its Inspection, or null if no push is pending.
 */
export function toInspectionPushDueAt({ firstPushAt, latestPushAt, lastPushInspectionAt }: PushWindow): Date | null {
	// require both ends of the push window
	if (!firstPushAt || !latestPushAt) {
		return null
	}

	// combine the quiet period and deadline with the cooldown
	const quiet = latestPushAt.getTime() + 300000
	const deadline = firstPushAt.getTime() + 900000
	const cooldown = lastPushInspectionAt ? lastPushInspectionAt.getTime() + DAY_MS : 0
	return new Date(Math.max(Math.min(quiet, deadline), cooldown))
}
