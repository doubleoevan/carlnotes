import { afterEach, beforeEach, mock, spyOn } from "bun:test"
import * as monitoring from "@carlnotes/server/monitoring"
import {
	type InspectionCheckpointStore,
	type InspectionRechecks,
	toFreshInspectionFindingPass,
} from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { type RecheckableInspectionFinding, recheckInspectionFindings } from "./recheckInspectionFindings"
import { toTestCheckpointStore } from "./repositoryReaderTestFixtures"

// Include short, paged and omitted files in the pinned tree.
const ORDERS_TEXT = "export function listOrders() {\n  return orders.map(load)\n}"
const LONG_TEXT = Array.from({ length: 1000 }, (_, i) => (i % 100 === 0 ? `function loadAll() {}` : `line ${i}`)).join(
	"\n",
)
export const SNAPSHOT_FILES = new Map([
	["api/orders.ts", ORDERS_TEXT],
	["api/long.ts", LONG_TEXT],
])
export const TREE_ENTRIES = [...SNAPSHOT_FILES.keys(), "vendor/big.ts"].map((filePath) => ({
	path: filePath,
	size: 10,
}))

export function setUpRecheckModel(): {
	sentRequests: Record<string, unknown>[]
	recheckModel: { mechanismStatus: "present" | "absent" | "uncertain" }
} {
	const sentRequests: Record<string, unknown>[] = []
	const recheckModel: { mechanismStatus: "present" | "absent" | "uncertain" } = { mechanismStatus: "present" }

	beforeEach(() => {
		sentRequests.length = 0
		recheckModel.mechanismStatus = "present"

		// Return the status selected by the current test.
		stubInspectModel(async (request) => {
			sentRequests.push(request)
			const isLong = JSON.stringify(request).includes("api/long.ts")
			const contradiction = isLong
				? { filePath: "api/long.ts", line: 1, exactSourceLine: "function loadAll() {}" }
				: { filePath: "api/orders.ts", line: 2, exactSourceLine: "return orders.map(load)" }
			return toStubTextTurn(
				JSON.stringify({
					mechanismStatus: recheckModel.mechanismStatus,
					contradiction,
					reason: isLong
						? "The current loadAll implementation has an empty body."
						: "The implementation maps local values without the reported network call.",
					severity: "high",
					isOnHotPath: true,
				}),
			)
		})
		spyOn(monitoring, "reportError").mockImplementation(() => undefined)
		spyOn(monitoring, "reportErrorName").mockImplementation(() => undefined)
	})

	// Restore the real provider and error handlers.
	afterEach(() => {
		mock.restore()
	})
	return { sentRequests, recheckModel }
}

export function toStoredInspectionFinding(
	inspectionFindingId: string,
	fields: Partial<RecheckableInspectionFinding> = {},
): RecheckableInspectionFinding {
	return {
		id: inspectionFindingId,
		fingerprint: `fingerprint-${inspectionFindingId}`,
		status: "open",
		filePath: "api/orders.ts",
		symbolName: "listOrders",
		findingType: "unboundedFanOut",
		startLine: 1,
		endLine: 3,
		mechanism: "Loads every order at once.",
		severity: "medium",
		isOnHotPath: false,
		...fields,
	}
}

// Supply an ended pass with the remaining architecture allowance.
export async function toCheckpointStore(
	sharedLimitDollars = 10,
	rechecks: InspectionRechecks | null = null,
): Promise<InspectionCheckpointStore> {
	const findingPass = { ...toFreshInspectionFindingPass(100), ending: { status: "finished" as const, riskPlaces: [] } }
	return toTestCheckpointStore({ pass: findingPass, sharedLimitDollars, rechecks })
}

// Run the recheck against the pinned test files. The recording keeps 1,500 of the reserved cents.
export function recheckStoredInspectionFindings(
	storedFindings: RecheckableInspectionFinding[],
	checkpointStore: InspectionCheckpointStore,
	reservedCents = 52_500,
): ReturnType<typeof recheckInspectionFindings> {
	return recheckInspectionFindings({
		reservedCents,
		inspectionKind: "performance",
		snapshotFiles: SNAPSHOT_FILES,
		repository: PRIVATE_REPOSITORY,
		treeEntries: TREE_ENTRIES,
		storedFindings,
		checkpointStore,
	})
}
