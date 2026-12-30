import { expect, test } from "bun:test"
import { toScanCalendarEntryStateLabel, toViewDateLabel } from "./scanCalendarCopy"

test("match each running calendar entry to its Topic action", () => {
	// Distinguish the actions even when no Skill guide has been published.
	const runningScan = { state: "running", kind: "scan" } as const
	expect(toScanCalendarEntryStateLabel(runningScan, false)).toBe("Carl is Brewing…")
	expect(toScanCalendarEntryStateLabel(runningScan, true)).toBe("Carl is updating…")
	expect(toScanCalendarEntryStateLabel({ state: "running", kind: "inspection" }, false)).toBe("Carl is inspecting…")
	expect(toScanCalendarEntryStateLabel({ state: "paused", kind: "scan" }, true)).toBe("Paused")
})

test("the date over the view is long at desktop width and m/d/yy on a phone, each with the zone", () => {
	const date = new Date(2026, 11, 11, 9)
	expect(toViewDateLabel(date, "Pacific Time", false)).toBe("Friday, December 11, 2026\u00a0· Pacific\u00a0Time")
	expect(toViewDateLabel(date, "Pacific Time", true)).toBe("12/11/26\u00a0· Pacific\u00a0Time")
})
