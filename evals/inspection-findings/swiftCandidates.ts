import { readSymbolRanges } from "@carlnotes/pipeline/inspections/inspectionSymbolRanges"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import type { InspectionFixture } from "./inspectionFixtures"

// Check the labels against real declarations and both maps before spending anything.
export async function checkHarborFixture({ snapshotFiles, labels }: InspectionFixture) {
	const { map } = await readSnapshotSource({ snapshotFiles, inspectionKind: "performance" })
	if (labels.plantedFindings.length !== 3 || labels.cleanSymbols.length !== 10) {
		throw Error("Incomplete harbor controls")
	}
	for (const { filePath, symbolName } of [...labels.plantedFindings, ...labels.cleanSymbols]) {
		// Use the exact source file in the pinned map.
		const mapFile = map.files.find((file) => file.path === filePath)
		if (!mapFile || readSymbolRanges({ mapFile, symbolName }).length !== 1) {
			throw Error(`Missing Swift symbol ${symbolName}`)
		}
	}
	// Require a same-target edge in both versions.
	const { previous } = await fixtureReadPlan("harbor-orders", snapshotFiles, "performance")
	for (const snapshot of [map, previous.map]) {
		const caller = snapshot.files.find((file) => file.path === "Sources/Harbor/Orders.swift")
		if (!caller?.references.includes("Sources/Harbor/MatchingOrders.swift")) {
			throw Error("Missing search caller")
		}
	}
}
