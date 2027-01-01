// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import { COMPONENT_PATH_PATTERN } from "./componentFiles"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { holdsSymbolName, readSymbolLines, type SymbolLines } from "./inspectionFindingFingerprint"
import { currentGuidanceEvidence, type SnapshotEvidence } from "./inspectionGuidanceEvidence"
import type { InspectionFileChanges } from "./inspectionRepositoryMap"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"

// Limit how much neighboring code a Security recheck can request.
export const MAX_RECHECK_NEIGHBOR_FILES = 4
export const MAX_RECHECK_NEIGHBOR_LINES = 200

// Include changed callers that can introduce a new guard around the cited symbol.
export function toRecheckSymbolLines({
	fileText,
	finding: inspectionFinding,
	snapshotEvidence,
	inspectionKind,
	fileChanges,
	isUnverifiedFinding,
	excerpts,
}: {
	fileText: string
	finding: RecheckableInspectionFinding
	snapshotEvidence: SnapshotEvidence
	inspectionKind: InspectionKind
	fileChanges?: InspectionFileChanges
	isUnverifiedFinding: boolean
	excerpts?: RecheckExcerpts
}): SymbolLines {
	// Fence supporting evidence together with the primary symbol.
	const symbolLines = readSymbolLines({ fileText, ...inspectionFinding })
	if (inspectionFinding.qualityEvidence) {
		const {
			inspectionGuidanceEvidence,
			dependencies: dependencySources,
			excerpts: quoted,
		} = currentGuidanceEvidence(snapshotEvidence, inspectionFinding)
		excerpts?.push(
			...quoted.filter(
				(row) =>
					inspectionKind === "performance" || !dependencySources.some((dependency) => dependency.source === row.source),
			),
		)
		if (inspectionKind === "performance") {
			symbolLines.text += `\n${JSON.stringify(dependencySources)}`
		}
		symbolLines.text += `\n${JSON.stringify(inspectionGuidanceEvidence)}`
	}

	// Describe the changed neighbors available to an incremental recheck.
	if (
		(inspectionKind === "security" || (inspectionKind === "performance" && inspectionFinding.qualityEvidence)) &&
		fileChanges
	) {
		symbolLines.text += toNeighborLines({
			snapshotEvidence,
			findingFilePath: inspectionFinding.filePath,
			changedPaths: fileChanges.changedPaths,
			isUnverifiedFinding,
			excerpts,
		})
	}
	return symbolLines
}

// the excerpts that a recheck shows, whose lines its answer may quote
type RecheckExcerpts = ReturnType<typeof currentGuidanceEvidence>["excerpts"]

// Bound each changed file while preserving line numbers.
function toNeighborLines({
	snapshotEvidence: { snapshotFiles, mapFilesByPath },
	findingFilePath,
	changedPaths,
	isUnverifiedFinding,
	excerpts,
}: {
	snapshotEvidence: SnapshotEvidence
	findingFilePath: string
	changedPaths: ReadonlySet<string>
	isUnverifiedFinding: boolean
	excerpts?: RecheckExcerpts
}): string {
	// Check changed callers before the files they import.
	const findingMapFile = mapFilesByPath.get(findingFilePath)
	const linkedPaths = new Set([...(findingMapFile?.callers ?? []), ...(findingMapFile?.references ?? [])])
	const neighborPaths = [...linkedPaths].filter((neighborPath) => neighborPath !== findingFilePath)
	const changedNeighborPaths = neighborPaths.filter((neighborPath) => changedPaths.has(neighborPath))

	// Let the other neighbors follow for an unverified finding. One of them can have changed before the last read.
	const otherNeighborPaths = isUnverifiedFinding
		? neighborPaths.filter((neighborPath) => !changedPaths.has(neighborPath))
		: []
	const shownNeighborPaths = [...changedNeighborPaths, ...otherNeighborPaths].slice(0, MAX_RECHECK_NEIGHBOR_FILES)

	// Preserve each neighbor’s path and original line numbers.
	return shownNeighborPaths
		.map((neighborPath) => {
			const neighborFileText = snapshotFiles.get(neighborPath) ?? ""
			const neighborLines = readSymbolLines({
				fileText: neighborFileText,
				symbolName: MODULE_SYMBOL_NAME,
				startLine: 1,
				endLine: MAX_RECHECK_NEIGHBOR_LINES,
			})
			excerpts?.push({ path: neighborPath, source: neighborLines.text, fromLine: 1 })
			const neighborTitle = changedPaths.has(neighborPath) ? "changed file" : "file that may have changed"
			return `\n\n${neighborTitle} ${neighborPath}:\n${neighborLines.text}`
		})
		.join("")
}

export function verifyStoredEvidence(
	inspectionFinding: RecheckableInspectionFinding,
	fileText: string | undefined,
	treePaths: Set<string>,
	snapshotEvidence: SnapshotEvidence,
	unaffectedPaths?: ReadonlySet<string>,
): InspectionRecheckResult | "possiblyMoved" | undefined {
	const { snapshotFiles } = snapshotEvidence
	// An unselected site can still contain the original problem.
	if (
		inspectionFinding.qualityEvidence?.sites.some(
			(evidenceSite) => treePaths.has(evidenceSite.path) && !snapshotFiles.has(evidenceSite.path),
		)
	) {
		return "possiblyMoved"
	}

	// A component can take its name from the path without spelling it anywhere in the file.
	const hasMatchingComponentSymbol =
		COMPONENT_PATH_PATTERN.test(inspectionFinding.filePath) &&
		snapshotEvidence.mapFilesByPath
			.get(inspectionFinding.filePath)
			?.symbols.some((symbol) => symbol.name === inspectionFinding.symbolName)
	// Look for a moved symbol before treating it as absent.
	if (
		!treePaths.has(inspectionFinding.filePath) ||
		(fileText !== undefined && !hasMatchingComponentSymbol && !holdsFindingSymbol(fileText, inspectionFinding))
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
	if (fileText !== undefined && hasUnchangedEvidence(inspectionFinding, snapshotEvidence, unaffectedPaths)) {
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
	snapshotEvidence: SnapshotEvidence,
	unaffectedPaths?: ReadonlySet<string>,
): boolean {
	return Boolean(
		unaffectedPaths?.has(inspectionFinding.filePath) &&
			inspectionFinding.status !== "fixedUnverified" &&
			inspectionFinding.fixGuidance &&
			inspectionFinding.evidenceDigest === currentGuidanceEvidence(snapshotEvidence, inspectionFinding).digest,
	)
}

// Send top-level findings for verification even without a symbol match.
function holdsFindingSymbol(fileText: string, inspectionFinding: RecheckableInspectionFinding): boolean {
	return (
		inspectionFinding.symbolName === MODULE_SYMBOL_NAME ||
		holdsSymbolName({ text: fileText, symbolName: inspectionFinding.symbolName })
	)
}
