import { collectPerformanceCandidates } from "@carlnotes/pipeline/inspections/performanceCandidates"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import type { InspectionFixture } from "./inspectionFixtures"

const expectedCandidatesByFindingType = new Map([
	["nPlusOneQuery", ["databaseQueries", "loopQuery", "15"]],
	["unboundedQuery", ["databaseQueries", "unboundedRead", "14"]],
	["unboundedFanOut", ["concurrencyAndJobs", "unboundedRead", "24"]],
	["synchronousIoOnHotPath", ["hotPathIo", "blockingRequest", "20"]],
])

/** Check planted operations and clean controls before the first model dispatch. */
export async function checkInventoryCandidates(fixture: InspectionFixture): Promise<void> {
	const { map: repositoryMap, candidates: sourceCandidates } = await readSnapshotSource({
		snapshotFiles: fixture.snapshotFiles,
		inspectionKind: "performance",
	})
	const inspectionFindingCandidatesBySubject = collectPerformanceCandidates({ sourceCandidates, repositoryMap })
	const selectedInspectionFindingCandidates = [...inspectionFindingCandidatesBySubject.values()].flat()
	function inSymbol(filePath: string, symbolName: string): typeof selectedInspectionFindingCandidates {
		// Locate each label in its own source range.
		const symbol = repositoryMap.files
			.find((file) => file.path === filePath)
			?.symbols.find((symbol) => symbol.name === symbolName)
		if (!symbol) {
			throw new Error(`Missing inventory symbol ${symbolName}`)
		}
		// Limit each planted match to the named operation.
		return selectedInspectionFindingCandidates.filter(
			(inspectionFindingCandidate) =>
				inspectionFindingCandidate.path === filePath &&
				inspectionFindingCandidate.line >= symbol.line &&
				inspectionFindingCandidate.line <= symbol.endLine,
		)
	}
	// Check the planted and clean label counts before matching the static candidates.
	if (fixture.labels.plantedFindings.length !== 4 || fixture.labels.cleanSymbols.length !== 3) {
		throw new Error("Inventory labels changed")
	}
	for (const label of fixture.labels.plantedFindings) {
		const expected = expectedCandidatesByFindingType.get(label.findingType)
		// Match both the subject and the original operation line.
		if (
			!expected ||
			!inSymbol(label.filePath, label.symbolName).some(
				(inspectionFindingCandidate) =>
					inspectionFindingCandidate.subject === expected[0] &&
					inspectionFindingCandidate.checkName === expected[1] &&
					inspectionFindingCandidate.line === Number(expected[2]),
			)
		) {
			throw new Error(`Missing inventory candidate for ${label.findingType}`)
		}
	}
	// Reject candidates on the bounded controls.
	for (const label of fixture.labels.cleanSymbols) {
		if (inSymbol(label.filePath, label.symbolName).length) {
			throw new Error(`Unexpected inventory candidate at ${label.symbolName}`)
		}
	}
}
