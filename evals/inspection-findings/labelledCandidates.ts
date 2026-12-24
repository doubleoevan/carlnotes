import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { readSymbolRanges } from "@carlnotes/pipeline/inspections/inspectionSymbolRanges"
import { collectPerformanceCandidates } from "@carlnotes/pipeline/inspections/performanceCandidates"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import type { InspectionFixture } from "./inspectionFixtures"

// the candidate of a planted finding: its subject, its check and the line of its operation. a map of them is keyed by
// the label's finding type, or by the label's symbol name if a fixture plants a type twice
export type ExpectedCandidate = [subject: string, checkName: string, line: number]

/**
 * Checks a Performance fixture's planted operations and clean controls against its labels with no model call.
 * Throws an error if the label counts changed, if a planted label has no expected candidate inside its symbol or if a
 * clean symbol holds a candidate.
 */
export async function checkLabelledCandidates(
	{ labels, snapshotFiles }: Pick<InspectionFixture, "labels" | "snapshotFiles">,
	{
		shortFixtureName,
		cleanSymbolCount,
		expectedCandidates,
	}: { shortFixtureName: string; cleanSymbolCount: number; expectedCandidates: Map<string, ExpectedCandidate> },
): Promise<void> {
	const { map: repositoryMap, candidates: sourceCandidates } = await readSnapshotSource({
		snapshotFiles,
		inspectionKind: "performance",
	})
	const inspectionFindingCandidatesBySubject = collectPerformanceCandidates({ sourceCandidates, repositoryMap })
	const selectedInspectionFindingCandidates = [...inspectionFindingCandidatesBySubject.values()].flat()
	function listSymbolCandidates(filePath: string, symbolName: string): typeof selectedInspectionFindingCandidates {
		// A label of a template names the whole file.
		if (symbolName === MODULE_SYMBOL_NAME) {
			return selectedInspectionFindingCandidates.filter(({ path }) => path === filePath)
		}
		// Locate each label in its own source range. A label can name a method with its class.
		const labelledFile = repositoryMap.files.find((mapFile) => mapFile.path === filePath)
		const symbolRanges = readSymbolRanges({ mapFile: labelledFile, symbolName })
		if (!symbolRanges.length) {
			throw new Error(`Missing ${shortFixtureName} symbol ${symbolName}`)
		}
		// Limit each planted match to the named operation.
		return selectedInspectionFindingCandidates.filter(
			({ path, line }) =>
				path === filePath && symbolRanges.some(({ startLine, endLine }) => startLine <= line && line <= endLine),
		)
	}
	// Check the planted and clean label counts before matching the static candidates.
	if (labels.plantedFindings.length !== expectedCandidates.size || labels.cleanSymbols.length !== cleanSymbolCount) {
		throw new Error(`The ${shortFixtureName} labels changed`)
	}
	for (const plantedFinding of labels.plantedFindings) {
		const { symbolName, findingType } = plantedFinding
		const expectedCandidate = expectedCandidates.get(symbolName) ?? expectedCandidates.get(findingType)
		// Match both the subject and the original operation line.
		if (
			!expectedCandidate ||
			!listSymbolCandidates(plantedFinding.filePath, symbolName).some(
				(inspectionFindingCandidate) =>
					inspectionFindingCandidate.subject === expectedCandidate[0] &&
					inspectionFindingCandidate.checkName === expectedCandidate[1] &&
					inspectionFindingCandidate.line === expectedCandidate[2],
			)
		) {
			throw new Error(`Missing ${shortFixtureName} candidate for ${findingType} in ${symbolName}`)
		}
	}
	// Reject candidates on the bounded controls.
	for (const cleanSymbol of labels.cleanSymbols) {
		if (listSymbolCandidates(cleanSymbol.filePath, cleanSymbol.symbolName).length) {
			throw new Error(`Unexpected ${shortFixtureName} candidate at ${cleanSymbol.symbolName}`)
		}
	}
}
