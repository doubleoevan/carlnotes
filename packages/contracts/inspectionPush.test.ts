import { expect, test } from "bun:test"
import { isInspectionPushDue } from "./inspectionPush"

test("push waits for five quiet minutes, up to fifteen, subject to the daily cooldown", () => {
	// check the quiet period after a push
	const window = { firstPushAt: new Date(0), latestPushAt: new Date(60000), lastPushInspectionAt: null }
	expect(isInspectionPushDue(window, new Date(359999))).toBe(false)
	expect(isInspectionPushDue(window, new Date(360000))).toBe(true)
	// bound the wait during a burst
	const burst = { ...window, latestPushAt: new Date(880000) }
	expect(isInspectionPushDue(burst, new Date(900000))).toBe(true)
	// respect the last inspection time
	const cooldown = { ...burst, lastPushInspectionAt: new Date(10000) }
	expect(isInspectionPushDue(cooldown, new Date(86400000))).toBe(false)
	expect(isInspectionPushDue(cooldown, new Date(86410000))).toBe(true)
})
