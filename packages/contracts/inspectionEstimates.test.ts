// inspection estimate tests: the estimate from the size default and the last succeeded totals, and the price of each
// subject a quote reads
import { expect, test } from "bun:test"
import type { InspectionModel } from "./enums"
import { toInspectionEstimateCents, toPriceWeightedInspectionBytes } from "./inspectionEstimates"

test("the estimate scales the size default by the last succeeded totals, held at 500 cents", () => {
	// totals that read the size estimated average to their mean, and a low mean is held at the minimum
	const toTestInspectionEstimateCents = (
		succeededTotalCostDollars: number[],
		readBytes: number,
		inspectableBytes: number,
	): number =>
		toInspectionEstimateCents({
			inspectionKind: "performance",
			defaultInspectionModel: "anthropicPremium",
			scopeBytes: succeededTotalCostDollars.length ? { hotPathIo: inspectableBytes } : undefined,
			succeededInspectionCosts: succeededTotalCostDollars.map((totalCostDollars) => ({
				totalCostDollars,
				inspectableBytes: readBytes,
				finderDollars: totalCostDollars - 2,
				subjectBytes: { hotPathIo: readBytes },
			})),
			inspectableBytes,
		})
	expect(toTestInspectionEstimateCents([22.1, 23.4, 25], 3_000_000, 3_000_000)).toBe(2350)
	expect(toTestInspectionEstimateCents([9, 10, 11], 3_000_000, 3_000_000)).toBe(1000)
	expect(toTestInspectionEstimateCents([3, 4, 5], 3_000_000, 3_000_000)).toBe(500)

	// Keep the two dollars of finishing spend fixed while halving finder work.
	expect(toTestInspectionEstimateCents([90.8], 14_800_000, 14_800_000)).toBe(9080)
	expect(toTestInspectionEstimateCents([90.8], 14_800_000, 7_400_000)).toBe(4640)

	// with no succeeded Inspection the measured size sets it
	expect(toTestInspectionEstimateCents([], 0, 2_900_000)).toBe(15567)
	expect(toTestInspectionEstimateCents([], 0, 14_800_000)).toBe(75079)
	expect(toTestInspectionEstimateCents([], 0, 600_000)).toBe(4065)
})

test("a first full quote prices overlapping Performance areas once", () => {
	const inspection = {
		inspectionKind: "performance" as const,
		defaultInspectionModel: "anthropicPremium" as const,
		inspectableBytes: 6_564_979,
		succeededInspectionCosts: [],
	}
	// Replay the saved file sizes with no complete baseline.
	const scopeBytes = {
		aiCalls: 93_521,
		hotPathIo: 6_564_979,
		databaseQueries: 4_592_321,
		capacityAndDeploys: 1_257_520,
		concurrencyAndJobs: 4_075_765,
		memoryAndAllocation: 6_564_979,
		frontendRenderingAndBundle: 3_608_715,
	}
	expect(toInspectionEstimateCents({ ...inspection, scopeBytes })).toBe(toInspectionEstimateCents(inspection))
})

test("a five-subject baseline scales only paid reading as subjects narrow and new ones enter", () => {
	const subjectBytes = {
		hotPathIo: 1000000,
		memoryAndAllocation: 1000000,
		databaseQueries: 1000000,
		concurrencyAndJobs: 1000000,
		frontendRenderingAndBundle: 1000000,
	}
	const succeededInspectionCost = { totalCostDollars: 110, finderDollars: 100, inspectableBytes: 1000000, subjectBytes }
	const estimateOptions = {
		inspectionKind: "performance" as const,
		inspectionModel: "anthropicPremium" as const,
		defaultInspectionModel: "anthropicPremium" as const,
		inspectableBytes: 1000000,
		succeededInspectionCosts: [succeededInspectionCost],
	}
	// Reduce two old scopes by half and keep the ten dollars of fixed work.
	const smallerSubjectBytes = { ...subjectBytes, concurrencyAndJobs: 500000, databaseQueries: 500000 }
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: subjectBytes })).toBe(11000)
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: smallerSubjectBytes })).toBe(9000)
	// Use the measured default rate for the two subjects absent from that read.
	const expanded = { ...smallerSubjectBytes, aiCalls: 122000, capacityAndDeploys: 87000 }
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: expanded })).toBe(9322)
	expect(toInspectionEstimateCents({ ...estimateOptions, scopeBytes: {} })).toBe(1000)
	// Preserve an observed free subject when the rest of the pass cost money.
	const measured = { ...succeededInspectionCost, subjectDollars: { hotPathIo: 0, databaseQueries: 100 } }
	expect(
		toInspectionEstimateCents({
			...estimateOptions,
			scopeBytes: { hotPathIo: 1000000 },
			succeededInspectionCosts: [measured],
		}),
	).toBe(1000)
})

test("a measured session enters its model's long tier only at that model's boundary", () => {
	// Keep concurrent 800 kB sessions independent even if their combined tokens would cross both tiers.
	const sessionCostRatio = (inspectionModel: InspectionModel, measuredPromptTokens: number): number =>
		toPriceWeightedInspectionBytes({ inspectableBytes: 800_000, inspectionModel, measuredPromptTokens }) / 800000
	expect(sessionCostRatio("grok4_7", 199999)).toBeLessThan(1)
	expect(sessionCostRatio("grok4_7", 200000)).toBeCloseTo(1.204)
	expect(sessionCostRatio("grok4_6", 200000)).toBeCloseTo(1.204)
	// Price the whole prompt, including the cached prefix, at the effective tier.
	for (const inspectionModel of ["openaiPremium", "openaiStandard"] as const) {
		expect(sessionCostRatio(inspectionModel, 200000)).toBe(sessionCostRatio(inspectionModel, 272000))
		expect(sessionCostRatio(inspectionModel, 272001)).toBeGreaterThan(sessionCostRatio(inspectionModel, 272000))
	}
	for (const inspectionModel of ["anthropicStandard", "gemini4Carbon", "glm5_3"] as const) {
		expect(sessionCostRatio(inspectionModel, 200000)).toBe(sessionCostRatio(inspectionModel, 300000))
	}
})

test("a complete 3.26 MB Performance receipt calibrates the reader separately from the finishing work", () => {
	// Replay the recorded finder mix against all short tiers at the largest observed prompt.
	for (const [inspectionModel, finderDollars] of Object.entries({
		anthropicPremium: 36.091625,
		anthropicStandard: 21.280117,
		openaiPremium: 42.560233,
		openaiStandard: 10.640058,
		gemini4Carbon: 21.280117,
		grok4_7: 21.713074,
		grok4_6: 21.713074,
		glm5_3: 12.326618,
	})) {
		const readerCostRatio =
			toPriceWeightedInspectionBytes({
				inspectableBytes: 3_261_762,
				inspectionModel: inspectionModel as InspectionModel,
				measuredPromptTokens: 165_889,
			}) / 3_261_762
		expect(Math.abs((readerCostRatio * 36.091625) / finderDollars - 1)).toBeLessThan(0.002)
	}
	// Test unchanged-scope historical scaling without claiming a second independent sample.
	const subjectBytes = { hotPathIo: 3261762 }
	const estimateCents = toInspectionEstimateCents({
		inspectionKind: "performance",
		inspectableBytes: 3261762,
		scopeBytes: subjectBytes,
		defaultInspectionModel: "anthropicPremium",
		succeededInspectionCosts: [
			{ inspectableBytes: 3_261_762, subjectBytes, finderDollars: 36.091625, totalCostDollars: 40.87576 },
		],
	})
	expect(estimateCents).toBe(4088)
})
