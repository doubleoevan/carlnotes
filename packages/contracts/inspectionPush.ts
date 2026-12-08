// The first push bounds a burst. Never let one Topic start more than once per hour from pushes.
type PushWindow = { firstPushAt: Date | null; latestPushAt: Date | null; lastPushInspectionAt: Date | null }
export function isInspectionPushDue(
	{ firstPushAt, latestPushAt, lastPushInspectionAt }: PushWindow,
	now: Date,
): boolean {
	if (!firstPushAt || !latestPushAt) {
		return false
	}
	const quiet = latestPushAt.getTime() + 300000
	const deadline = firstPushAt.getTime() + 900000
	const cooldown = lastPushInspectionAt ? lastPushInspectionAt.getTime() + 3600000 : 0
	return now.getTime() >= Math.max(Math.min(quiet, deadline), cooldown)
}
