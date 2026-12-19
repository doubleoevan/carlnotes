// the read history tests: an incremental read's update names the areas whose files differ from the last read's hashes.
// an incremental read that a deploy interrupted keeps its confirmed mode
import { expect, test } from "bun:test"
import {
	type InspectionReadPlan,
	inspectionUpdate,
	isIncrementalReadInterrupted,
	pinInspectionRead,
} from "./inspectionReadHistory"
import type { PinnedInspectionRow } from "./pinnedInspection"

// a read plan of three files. the last read knew two of the files and had another hash for one file
function toReadPlan(readMode: "incremental" | "full"): InspectionReadPlan {
	const readPlan = {
		map: {
			files: [
				{ path: "apps/api/orders.ts", hash: "changed" },
				{ path: "apps/api/users.ts", hash: "same" },
				{ path: "packages/core/money.ts", hash: "new" },
			],
		},
		decision: { mode: readMode, removed: ["scripts/seed.ts"] },
		prior: {
			hashes: new Map([
				["apps/api/orders.ts", "earlier"],
				["apps/api/users.ts", "same"],
			]),
		},
		commitCount: 4,
	}
	return readPlan as unknown as InspectionReadPlan
}

test("an incremental read's update names the areas of the changed, new and removed files", () => {
	expect(inspectionUpdate(toReadPlan("incremental"))).toEqual({
		commitCount: 4,
		areas: ["apps/api", "packages/core", "scripts/seed.ts"],
	})
})

test("a full read has no update", () => {
	expect(inspectionUpdate(toReadPlan("full"))).toBeUndefined()
})

test("an incremental read whose baseline a deploy outdated keeps its confirmed mode, and any other change is refused", async () => {
	// a pass that was confirmed as an incremental read and the full read that a new replica plans for the pass
	const pinned = { readAlias: "inspection-findings", readMode: "incremental" } as PinnedInspectionRow
	const fullReadPlan = { aiModelAlias: "inspection-findings", decision: { mode: "full" as const } }

	// only a pinned incremental read over an outdated baseline counts as interrupted
	expect(isIncrementalReadInterrupted(pinned, { isBaselineOutdated: true })).toBe(true)
	expect(isIncrementalReadInterrupted(pinned, { isBaselineOutdated: false })).toBe(false)
	expect(isIncrementalReadInterrupted({ ...pinned, readMode: "full" }, { isBaselineOutdated: true })).toBe(false)
	expect(isIncrementalReadInterrupted({ ...pinned, readAlias: null }, { isBaselineOutdated: true })).toBe(false)

	// the interrupted pass is accepted and can close with its report. another model or mode is refused
	await expect(pinInspectionRead(pinned, { ...fullReadPlan, isBaselineOutdated: true })).resolves.toBeUndefined()
	await expect(pinInspectionRead(pinned, fullReadPlan)).rejects.toThrow("Inspection estimate changed")
	await expect(
		pinInspectionRead(pinned, { ...fullReadPlan, aiModelAlias: "another-model", isBaselineOutdated: true }),
	).rejects.toThrow("Inspection estimate changed")
})
