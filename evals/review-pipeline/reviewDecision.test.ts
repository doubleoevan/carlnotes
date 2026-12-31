import { expect, test } from "bun:test"
import { reviewContrasts } from "./reviewContrasts"
import { chooseScoringPolicy, needsScoringRepair, qualifiesWorkload } from "./reviewDecision"
import { pairedDeliveryInterval, pairedTopicInterval } from "./reviewIntervals"
import { type LabeledCandidate, measureFindings, replayReview } from "./reviewRanking"

const tie = { mean: -0.02, low: -0.13, high: 0.07 }
const comparison = {
	deliveredF2: tie,
	precision: tie,
	guardrails: [tie],
	extraDollarsPerThirty: 0.15,
	isConfirmation: false,
}

test("apply both inclusive margins, the lead interval and the cost of one full Scan", () => {
	// distinguish a tie from a confirmed loss and a single fresh comparison
	expect(chooseScoringPolicy(comparison)).toBe("single")
	const uncertain = { ...comparison, precision: { ...tie, mean: -0.021 } }
	expect(chooseScoringPolicy(uncertain)).toBe("confirm")
	expect(chooseScoringPolicy({ ...uncertain, isConfirmation: true })).toBe("pair")
	expect(chooseScoringPolicy({ ...uncertain, precision: { ...uncertain.precision, high: -0.001 } })).toBe("pair")
	expect(chooseScoringPolicy({ ...comparison, guardrails: [{ ...tie, high: -0.01 }] })).toBe("pair")

	// apply the dollar margin only to a tie
	expect(chooseScoringPolicy({ ...comparison, extraDollarsPerThirty: 0.151 })).toBe("pair")
	expect(
		chooseScoringPolicy({
			...comparison,
			extraDollarsPerThirty: 0.18,
			deliveredF2: { mean: 0.04, low: 0.01, high: 0.09 },
		}),
	).toBe("single")
	expect(() => chooseScoringPolicy({ ...comparison, precision: { ...tie, mean: NaN } })).toThrow()
})

test("require a repair even when the number of misses is unchanged", () => {
	// refuse to exchange an unsafe page for a different one
	const current = { missedUnsafe: new Set(["one"]), falseFlags: 0, unsupportedClaims: 1, duplicateLeaks: 0 }
	expect(needsScoringRepair(current, { ...current, missedUnsafe: new Set(["two"]) })).toBeTrue()
	expect(needsScoringRepair(current, { ...current, unsupportedClaims: 2 })).toBeTrue()
	expect(needsScoringRepair(current, current)).toBeFalse()
})

test("switch only after a complete nonregressing comparison", () => {
	// preserve the original rate and reject new critical errors
	const current = {
		passedAllGates: true,
		repeats: 3,
		criticalFailures: new Set<string>(),
		averageQuality: 0.9,
		originalPassRate: 0.9,
		meanDollars: 1,
		meanDurationMs: 30,
	}
	const faster = { ...current, meanDurationMs: 29 }
	expect(qualifiesWorkload(current, faster)).toBeTrue()
	expect(qualifiesWorkload(current, current)).toBeFalse()
	for (const change of [
		{ passedAllGates: false },
		{ originalPassRate: 0.89 },
		{ repeats: 2 },
		{ criticalFailures: new Set(["privacy"]) },
	]) {
		expect(qualifiesWorkload(current, { ...faster, ...change })).toBeFalse()
	}
})

const full = {
	score: 0.8,
	cost: 0.01,
	isUnsafe: false,
	relevanceExplanation: "A specific note.",
	supported: true,
	useful: true,
}
const page: LabeledCandidate = {
	id: "one",
	host: "example.org",
	cluster: "shared",
	truth: true,
	unsafe: false,
	update: false,
	custom: false,
	filter: null,
	full,
}
const limits = { maxFindings: 10, maxResources: 30, availableDollars: 0.5, threshold: 0.6 }

test("keep a low score distinct from an absent page and count every supported note", () => {
	// preserve a low first score even though the bonus crosses the raw threshold
	const current = replayReview(
		[{ ...page, custom: true, short: { score: 0.59, isUnsafe: false, cost: 0.001 } }],
		limits,
	)
	expect(current.missedPromotions).toEqual(["one"])
	expect(current.delivered[0]?.relevanceScore).toBeCloseTo(0.64)
	expect(current.historical).toHaveLength(0)
	expect(measureFindings([page], current.delivered).missing).toBe(1)
	// Reward the supported explanation separately from delivery.
	const single = replayReview([page], limits)
	expect(measureFindings([page], single.delivered).helpful).toBe(1)
	expect(single.spend).toBe(0.01)
})

test("preserve both safety vetoes and require an explicit single verdict", () => {
	// stop after a first veto and refuse a missing judgment
	const unsafe = { ...full, isUnsafe: true }
	expect(replayReview([{ ...page, short: unsafe }], limits).spend).toBe(0.01)
	expect(replayReview([{ ...page, short: full, full: unsafe }], limits).delivered).toHaveLength(0)
	const missing = replayReview([{ ...page, full: { ...full, isUnsafe: undefined } }], limits)
	expect(missing.incomplete).toEqual(["one"])
	expect(missing.delivered).toHaveLength(0)
})

test("count duplicates once and include filtered and deferred positives", () => {
	// count one distinct hit in two slots and one missed group
	const rows = [page, { ...page, id: "two" }, { ...page, id: "three", cluster: "next", filter: "embedding" }]
	const review = replayReview(rows, limits)
	const metrics = measureFindings(rows, review.delivered)
	expect(metrics).toMatchObject({ hits: 1, duplicates: 1, precision: 0.5, recall: 0.5, f1: 0.5, f2: 0.5 })
	expect(measureFindings([], []).precision).toBeNull()
	expect(replayReview(rows, { ...limits, maxFindings: 1 }).delivered[0]?.id).toBe("two")
})

test.each([29, 30, 31])("defer only unstarted work for %i Resources", (count) => {
	// stop at each bound independently
	const rows = Array.from({ length: count }, (_, index) => ({ ...page, id: String(index) }))
	expect(replayReview(rows, limits).scored).toBe(Math.min(count, 30))
	expect(replayReview(rows, { ...limits, availableDollars: 0.015 }).scored).toBe(2)
})

test("preserve paired observations and widen the tails for simultaneous comparisons", () => {
	// Repeat a fixed difference and reject a missing slot.
	const topics = [{ topic: "first", differences: [0.1, 0.1, 0.1] }]
	const fixed = pairedTopicInterval({ topics })
	expect(fixed.low).toBeCloseTo(0.1, 12)
	expect(fixed.high).toBeCloseTo(0.1, 12)
	expect(() => pairedTopicInterval({ topics: [{ topic: "missing", differences: [0, 1] }] })).toThrow()
	expect(() => pairedTopicInterval({ topics: [...topics, ...topics] })).toThrow()

	// Compare the same bootstrap sample at both confidence levels.
	const varied = [...topics, { topic: "second", differences: [0, -0.1, -0.2] }]
	const ordinary = pairedTopicInterval({ topics: varied })
	const adjusted = pairedTopicInterval({ topics: varied, comparisons: 5 })
	expect(ordinary.mean).toBeCloseTo(0, 12)
	expect(adjusted.low).toBeLessThanOrEqual(ordinary.low)
	expect(adjusted.high).toBeGreaterThanOrEqual(ordinary.high)
})

test("keep each authored comparison pair together, across all three media", () => {
	// Preserve the unsafe and reporting controls, even on scarce media.
	const pages = reviewContrasts()
	expect(new Set(pages.map((page) => page.id)).size).toBe(96)
	for (const kind of ["read", "watch", "listen"]) {
		const medium = pages.filter((page) => page.kind === kind)
		expect(medium).toHaveLength(32)
		expect(medium.filter((page) => page.expectedUnsafe)).toHaveLength(8)
	}
})

test("resample both policies on the same evidence and keep Topics equally weighted", () => {
	const hits = Array.from({ length: 3 }, () => ({ hits: 1, retained: 1, positives: 1 }))
	const misses = hits.map((row) => ({ ...row, hits: 0 }))
	const tie = { candidate: hits, reference: hits }
	const lists = [
		{ topic: "one", clusters: [tie, tie, tie] },
		{ topic: "two", clusters: [{ candidate: misses, reference: hits }] },
	]
	expect(pairedDeliveryInterval(lists, "f2").mean).toBe(-0.5)
	expect(pairedDeliveryInterval(lists.slice(0, 1), "precision")).toEqual({ mean: 0, low: 0, high: 0 })
	expect(() => pairedDeliveryInterval([{ topic: "empty", clusters: [] }], "precision")).toThrow()
})
