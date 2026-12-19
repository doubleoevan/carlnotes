import { expect, test } from "bun:test"
import { fitInspectionEstimates, projectInspectionCost, projectInspectionSubjectCost } from "./inspectionCalibration"

test("scale both files and bytes while counting fixed work once", () => {
	const partialSubjectUsage = {
		scopeFiles: 100,
		filesRead: 10,
		scopeBytes: 2000,
		openedFileBytes: 400,
		dollars: 2,
		coverage: "incomplete" as const,
	}
	expect(projectInspectionSubjectCost(partialSubjectUsage)).toBe(15)
	expect(projectInspectionSubjectCost({ ...partialSubjectUsage, setupDollars: 1 })).toBe(8.5)
	expect(projectInspectionSubjectCost({ ...partialSubjectUsage, openedFileBytes: 0 })).toBe(20)
	const sample = {
		subjects: [partialSubjectUsage],
		actualDollars: 5,
		inspectableBytes: 1e6,
		isComplete: false,
		scriptDollars: 0.5,
		priceRatio: 1,
	}
	const partialProjection = projectInspectionCost(sample)
	expect(partialProjection.scaledDollars).toBe(18)
	expect(projectInspectionCost({ ...sample, subjects: [{ ...partialSubjectUsage, setupDollars: 1 }] })).toMatchObject({
		fixedDollars: 4,
		scaledDollars: 11.5,
	})
	// Weight the complete reading four times as heavily.
	const completeProjection = projectInspectionCost({
		...sample,
		subjects: [{ ...partialSubjectUsage, coverage: "read" }],
		isComplete: true,
	})
	expect(completeProjection.scaledDollars).toBe(5)
	expect(fitInspectionEstimates([partialProjection, completeProjection], false)).toEqual({
		defaultEstimateFixedCents: 300,
		defaultEstimateCentsPerMegabyte: 460,
		defaultEstimateScriptCents: 50,
	})
})
