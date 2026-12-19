import { describe, expect, test } from "bun:test"
import {
	INSPECTION_SIZE_LIMIT_BYTES,
	inspectionFailureReasons,
	toInspectionSizeText,
} from "@carlnotes/contracts/inspections"
import {
	toFailureLine,
	toInspectionEstimateFailedLine,
	toInspectionStartRefusalLine,
	toModulesPicker,
	toPauseLine,
} from "./inspectionRepositoryActions"
import { toModulePickTotal } from "./newInspectionModules"

// two modules, one over the limit alone
const MODULES = [
	{ path: "apps/web", inspectableBytes: 12_400_000 },
	{ path: "apps/data", inspectableBytes: INSPECTION_SIZE_LIMIT_BYTES + 5_000_000 },
]

describe("inspection repository actions", () => {
	test("an unavailable pause says the repository is private or was deleted", () => {
		expect(toPauseLine("unavailable")).toContain("is private or was deleted")
		expect(toPauseLine("unknown")).toBe("Inspections of this repository are paused.")
	})

	test("no failure line names a pause, the recording pause included", () => {
		for (const failureReason of inspectionFailureReasons) {
			expect(toFailureLine(failureReason).toLowerCase()).not.toContain("pause")
		}
		expect(toFailureLine("recordingPaused")).toBe(
			"The last inspection failed. The next scheduled inspection will try again.",
		)
	})

	test("a start with no pause reason avoids a reset date and a short budget names the cents", () => {
		expect(toInspectionStartRefusalLine({ refusal: "paused" })).toBe(
			"Carl couldn’t start this inspection. Check the topic and try again.",
		)
		expect(toInspectionStartRefusalLine({ refusal: "short", shortCents: 1250 })).toBe(
			"This month's budget is short by $12.50 for this inspection.",
		)
		expect(toInspectionStartRefusalLine({ refusal: "unchanged" })).toContain("nothing new to inspect")
	})

	test("a failed estimate of a paused repository asks for Check again, and any other names repository access", () => {
		expect(toInspectionEstimateFailedLine("archived")).toBe(
			"Inspections of this repository are paused. Check it again first.",
		)
		expect(toInspectionEstimateFailedLine(null)).toBe(
			"Couldn’t estimate this inspection. Check repository access and try again.",
		)
	})

	test("a saved whole repository keeps its measured size, and a saved pick has none", () => {
		expect(toModulesPicker({ modules: MODULES, modulePaths: null, inspectableBytes: 30_000_000 })).toEqual({
			modules: MODULES,
			savedPaths: [],
			wholeRepositoryBytes: 30_000_000,
			refusalLine: null,
			isSavable: true,
		})
		expect(
			toModulesPicker({ modules: MODULES, modulePaths: ["apps/web"], inspectableBytes: 12_400_000 }),
		).toMatchObject({ savedPaths: ["apps/web"], wholeRepositoryBytes: null })
	})

	test("a saved whole repository warns when the selected bytes fit but some files did not", () => {
		const picker = toModulesPicker({
			modules: MODULES,
			modulePaths: null,
			inspectableBytes: 49_999_999,
			omittedFileCount: 1,
		})
		expect(toModulePickTotal({ ...picker, modulePaths: [] })?.isOverLimit).toBe(true)
		expect(toModulePickTotal({ ...picker, modulePaths: ["apps/web"] })?.isOverLimit).toBe(false)
	})

	test("a refused read keeps its modules and cannot be saved, and a read under way shows nothing", () => {
		expect(toModulesPicker({ refusal: "unavailable", modules: MODULES })).toMatchObject({
			modules: MODULES,
			refusalLine: "This repository is private or was deleted, so its workspaces can't be read.",
			isSavable: false,
		})
		expect(toModulesPicker(undefined)).toMatchObject({ modules: [], refusalLine: null, isSavable: false })
	})

	test("a pick totals its modules, and none picked totals the whole repository if its size is known", () => {
		expect(toModulePickTotal({ modules: MODULES, modulePaths: ["apps/web"], wholeRepositoryBytes: null })).toEqual({
			totalText: toInspectionSizeText(12_400_000),
			isOverLimit: false,
			inspectableBytes: 12_400_000,
		})
		expect(
			toModulePickTotal({ modules: MODULES, modulePaths: ["apps/data"], wholeRepositoryBytes: null })?.isOverLimit,
		).toBe(true)
		expect(toModulePickTotal({ modules: MODULES, modulePaths: [], wholeRepositoryBytes: null })).toBeNull()
	})
})
