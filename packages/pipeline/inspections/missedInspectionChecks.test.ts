// the missed check tests: which gaps of a report leave its finished read whole
import { expect, test } from "bun:test"
import { type InspectionGap, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { hasOnlyFollowUpGaps } from "./missedInspectionChecks"

test("only the checks that follow a read, and the provider they need, can be missing from a read that is kept", () => {
	// ask about every reason on its own, so that a new one has to choose its side here
	const reasons = Object.keys(inspectionGapLabels) as InspectionGap["reason"][]
	const keptReasons = reasons.filter((reason) => hasOnlyFollowUpGaps([{ reason }]))
	expect(keptReasons.toSorted()).toEqual(["earlierRecheck", "guidance", "outage", "package", "provider", "recheck"])

	// one other gap beside them drops the read, and so does a report that recorded none
	expect(hasOnlyFollowUpGaps(keptReasons.map((reason) => ({ reason })))).toBe(true)
	for (const reason of reasons.filter((gapReason) => !keptReasons.includes(gapReason))) {
		expect(hasOnlyFollowUpGaps([{ reason: "recheck" }, { reason }])).toBe(false)
	}
	for (const gaps of [[], null, undefined]) {
		expect(hasOnlyFollowUpGaps(gaps)).toBe(false)
	}
})
