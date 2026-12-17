// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { holdsSymbolName, readSymbolLines, type SymbolLines } from "./inspectionFindingFingerprint"
import { currentGuidanceEvidence, readSnapshotMapFiles } from "./inspectionGuidanceEvidence"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"

// Limit how much neighboring code a Security recheck can request.
const MAX_RECHECK_NEIGHBOR_FILES = 4
const MAX_RECHECK_NEIGHBOR_LINES = 200

// Include changed callers that can introduce a new guard around the cited symbol.
export function toRecheckSymbolLines({
	fileText,
	finding: inspectionFinding,
	snapshotFiles,
	inspectionKind,
	unchangedFiles,
}: {
	fileText: string
	finding: RecheckableInspectionFinding
	snapshotFiles: Map<string, string>
	inspectionKind: InspectionKind
	unchangedFiles?: ReadonlySet<string>
}): SymbolLines {
	// Fence supporting evidence together with the primary symbol.
	const symbolLines = readSymbolLines({ fileText, ...inspectionFinding })
	if (inspectionFinding.qualityEvidence) {
		const { inspectionGuidanceEvidence, dependencies: dependencySources } = currentGuidanceEvidence(
			snapshotFiles,
			inspectionFinding,
		)
		if (inspectionKind === "performance") {
			symbolLines.text += `\n${JSON.stringify(dependencySources)}`
		}
		symbolLines.text += `\n${JSON.stringify(inspectionGuidanceEvidence)}`
	}

	// Describe the changed neighbors available to an incremental recheck.
	if (
		(inspectionKind === "security" || (inspectionKind === "performance" && inspectionFinding.qualityEvidence)) &&
		unchangedFiles
	) {
		symbolLines.text += toChangedNeighborLines(snapshotFiles, inspectionFinding.filePath, unchangedFiles)
	}
	return symbolLines
}

// Bound each changed file while preserving line numbers.
function toChangedNeighborLines(
	snapshotFiles: Map<string, string>,
	findingFilePath: string,
	unchangedFiles: ReadonlySet<string>,
): string {
	// Check changed callers before the files they import.
	const findingMapFile = readSnapshotMapFiles(snapshotFiles).get(findingFilePath)
	const neighborPaths = [...(findingMapFile?.callers ?? []), ...(findingMapFile?.references ?? [])]
	const changedNeighborPaths = [...new Set(neighborPaths)]
		.filter((neighborPath) => neighborPath !== findingFilePath && !unchangedFiles.has(neighborPath))
		.slice(0, MAX_RECHECK_NEIGHBOR_FILES)

	// Preserve each neighbor’s path and original line numbers.
	return changedNeighborPaths
		.map((neighborPath) => {
			const neighborFileText = snapshotFiles.get(neighborPath) ?? ""
			const neighborLines = readSymbolLines({
				fileText: neighborFileText,
				symbolName: MODULE_SYMBOL_NAME,
				startLine: 1,
				endLine: MAX_RECHECK_NEIGHBOR_LINES,
			})
			return `\n\nchanged file ${neighborPath}:\n${neighborLines.text}`
		})
		.join("")
}

export function verifyStoredEvidence(
	inspectionFinding: RecheckableInspectionFinding,
	fileText: string | undefined,
	treePaths: Set<string>,
	snapshotFiles: Map<string, string>,
	unchangedFiles?: ReadonlySet<string>,
): InspectionRecheckResult | "possiblyMoved" | undefined {
	// An unselected site can still contain the original problem.
	if (
		inspectionFinding.qualityEvidence?.sites.some(
			(evidenceSite) => treePaths.has(evidenceSite.path) && !snapshotFiles.has(evidenceSite.path),
		)
	) {
		return "possiblyMoved"
	}

	// Look for a moved symbol before treating it as absent.
	if (
		!treePaths.has(inspectionFinding.filePath) ||
		(fileText !== undefined && !holdsFindingSymbol(fileText, inspectionFinding))
	) {
		// A matching name elsewhere can be a move or an unrelated namesake. Neither proves a fix.
		if (inspectionFinding.symbolName === MODULE_SYMBOL_NAME) {
			return "possiblyMoved"
		}

		// Check for the same name in another file.
		for (const fileText of snapshotFiles.values()) {
			if (holdsFindingSymbol(fileText, inspectionFinding)) {
				return "possiblyMoved"
			}
		}
		return { mechanismStatus: "absent", isCut: false }
	}
	// Compare every retained issue with the pinned implementation. Manual fix claims always get a fresh judgment.
	if (fileText !== undefined && hasUnchangedEvidence(inspectionFinding, snapshotFiles, unchangedFiles)) {
		return {
			mechanismStatus: "present",
			isCut: false,
			severity: inspectionFinding.severity,
			isOnHotPath: inspectionFinding.isOnHotPath,
		}
	}
}
function hasUnchangedEvidence(
	inspectionFinding: RecheckableInspectionFinding,
	snapshotFiles: Map<string, string>,
	unchangedFiles?: ReadonlySet<string>,
): boolean {
	return Boolean(
		unchangedFiles?.has(inspectionFinding.filePath) &&
			inspectionFinding.status !== "fixedUnverified" &&
			inspectionFinding.fixGuidance &&
			inspectionFinding.evidenceDigest === currentGuidanceEvidence(snapshotFiles, inspectionFinding).digest,
	)
}

// Send top-level findings for verification even without a symbol match.
function holdsFindingSymbol(fileText: string, inspectionFinding: RecheckableInspectionFinding): boolean {
	return (
		inspectionFinding.symbolName === MODULE_SYMBOL_NAME ||
		holdsSymbolName({ text: fileText, symbolName: inspectionFinding.symbolName })
	)
}
