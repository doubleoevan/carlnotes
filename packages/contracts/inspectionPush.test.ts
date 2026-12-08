import { expect, test } from "bun:test"
import { isInspectionPushDue } from "./inspectionPush"

test("push waits for five quiet minutes, up to fifteen, subject to the hourly cooldown", () => {
	const window = { firstPushAt: new Date(0), latestPushAt: new Date(60000), lastPushInspectionAt: null }
	expect(isInspectionPushDue(window, new Date(359999))).toBe(false)
	expect(isInspectionPushDue(window, new Date(360000))).toBe(true)
	const burst = { ...window, latestPushAt: new Date(880000) }
	expect(isInspectionPushDue(burst, new Date(900000))).toBe(true)
	const cooldown = { ...burst, lastPushInspectionAt: new Date(10000) }
	expect(isInspectionPushDue(cooldown, new Date(3600000))).toBe(false)
	expect(isInspectionPushDue(cooldown, new Date(3610000))).toBe(true)
})
