import { expect, test } from "bun:test"
import { toRemainingCountTexts, toScanCalendarEntryStateLabel, toViewDateLabel } from "./scanCalendarCopy"

test("match each running calendar entry to its Topic action", () => {
	// Distinguish the actions even when no Skill guide has been published.
	const runningEntry = { state: "running" } as const
	expect(toScanCalendarEntryStateLabel(runningEntry, { topicKind: "topic" })).toBe("Carl is Brewing…")
	expect(toScanCalendarEntryStateLabel(runningEntry, { topicKind: "skill" })).toBe("Carl is updating…")
	expect(toScanCalendarEntryStateLabel(runningEntry, { topicKind: "releases" })).toBe("Carl is updating…")
	expect(toScanCalendarEntryStateLabel(runningEntry, { topicKind: "inspection" })).toBe("Carl is inspecting…")
	expect(toScanCalendarEntryStateLabel({ state: "paused" }, { topicKind: "skill" })).toBe("Paused")
})

test("the schedule card counts each kind of Topic by itself", () => {
	// a response with the count of each kind. its older Scan count includes the Skills and the Releases
	const remainingCountsByTopicKind = { topic: 2, inspection: 1, skill: 1, releases: 4 }
	const olderRemainingCounts = { scansLeftCount: 7, inspectionsLeftCount: 1, skillsLeftCount: 1 }
	expect(toRemainingCountTexts({ ...olderRemainingCounts, remainingCountsByTopicKind })).toEqual([
		"2 brews",
		"1 inspection",
		"1 Skill",
		"4 Releases",
	])
	expect(toRemainingCountTexts({ ...olderRemainingCounts, remainingCountsByTopicKind: { topic: 0 } })).toEqual([
		"0 brews",
	])

	// a response from before the count of each kind
	expect(toRemainingCountTexts({ scansLeftCount: 3, inspectionsLeftCount: 1, skillsLeftCount: 1 })).toEqual([
		"2 brews",
		"1 inspection",
		"1 Skill",
	])
	expect(toRemainingCountTexts({ scansLeftCount: 3, inspectionsLeftCount: 0 })).toEqual(["3 brews"])
})

test("the date over the view is long at desktop width and m/d/yy on a phone, each with the zone", () => {
	const date = new Date(2026, 11, 11, 9)
	expect(toViewDateLabel(date, "Pacific Time", false)).toBe("Friday, December 11, 2026\u00a0· Pacific\u00a0Time")
	expect(toViewDateLabel(date, "Pacific Time", true)).toBe("12/11/26\u00a0· Pacific\u00a0Time")
})
