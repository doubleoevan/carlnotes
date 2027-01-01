// the missed check tests: which gaps of a report leave its finished read whole, and which reports readers see as partial
import { expect, test } from "bun:test"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import { type InspectionGap, inspectionGapLabels } from "@carlnotes/contracts/inspections"
import { toInspectionReportCard } from "./inspectionReportCard"
import { hasOnlyFollowUpGaps, toShownReadReasons, toShownReportCard } from "./missedInspectionChecks"

// the report card of an incomplete Performance report, with the areas that its read did not finish
function toIncompleteReportCard(...unfinishedSubjects: string[]): StoredInspectionReportCard {
	return toInspectionReportCard({
		inspectionKind: "performance",
		subjectsWithInspectionFindingCandidates: new Set(["aiCalls"]),
		isPartial: true,
		unfinishedSubjects,
		findings: [],
		inspectedLineCount: 10_000,
		fixedCount: 0,
	})
}

// the read reasons of an incomplete Inspection
const INCOMPLETE_READ_REASONS = ["model", "incomplete"]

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

test("a report that read every area and misses only follow-up checks is not shown as partial", () => {
	// miss the checks themselves, or lose the provider during the rechecks. one area has nothing to read
	const reportCard = toIncompleteReportCard()
	expect(reportCard.coverageLabel).toBe("Partial: 6 of 6 areas")
	const followUpGapMetrics: Record<string, number>[] = [
		{ partial_recheck: 1, partial_earlierRecheck: 1, partial_guidance: 1 },
		{ partial_package: 1, partial_parseWallMs: 20 },
		{ partial_outage: 1, partial_recheck: 1, partial_provider: 1 },
	]
	for (const recoveryMetrics of followUpGapMetrics) {
		const { isPartial: _isPartial, coverageLabel: _coverageLabel, ...shownReportCard } = reportCard
		expect(toShownReportCard(reportCard, recoveryMetrics)).toEqual(shownReportCard)
		expect(toShownReadReasons({ readReasons: INCOMPLETE_READ_REASONS, reportCard, recoveryMetrics })).toEqual(["model"])
	}
})

test("a report keeps its partial label if an area is unfinished, another gap is recorded or the reason is unknown", () => {
	for (const [reportCard, recoveryMetrics] of [
		// the report card alone lists an area whose files the read did not all open
		[toIncompleteReportCard("hotPathIo"), { partial_recheck: 1 }],
		// an outage that ends the read is recorded without a missed recheck. a small read had already opened every file
		[toIncompleteReportCard("hotPathIo"), { partial_outage: 1 }],
		[toIncompleteReportCard(), { partial_outage: 1, partial_provider: 1 }],
		// every area finished, and something other than a follow-up check is missing
		[toIncompleteReportCard(), { partial_static: 1, partial_recheck: 1 }],
		[toIncompleteReportCard(), { partial_stopped: 1 }],
		// an older report without a recorded reason
		[toIncompleteReportCard(), { partial_parseWallMs: 20 }],
		[toIncompleteReportCard(), null],
	] as const) {
		expect(toShownReportCard(reportCard, recoveryMetrics)).toEqual(reportCard)
		expect(toShownReadReasons({ readReasons: INCOMPLETE_READ_REASONS, reportCard, recoveryMetrics })).toEqual(
			INCOMPLETE_READ_REASONS,
		)
	}
})

test("an Inspection without a report card stays partial, and a complete one keeps its reasons", () => {
	const recoveryMetrics = { partial_recheck: 1 }
	expect(toShownReadReasons({ readReasons: INCOMPLETE_READ_REASONS, reportCard: null, recoveryMetrics })).toEqual(
		INCOMPLETE_READ_REASONS,
	)
	expect(toShownReadReasons({ readReasons: ["first"], reportCard: null, recoveryMetrics: null })).toEqual(["first"])
	expect(toShownReadReasons({ readReasons: null, reportCard: null, recoveryMetrics: null })).toBeNull()
})

test("a report card without a score keeps its label", () => {
	const reportCard = { ...toIncompleteReportCard(), score: null }
	expect(toShownReportCard(reportCard, { partial_package: 1 })).toEqual(reportCard)
})
