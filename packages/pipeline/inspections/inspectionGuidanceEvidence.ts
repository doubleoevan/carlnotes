import { createHash } from "node:crypto"
import {
	FINDING_TYPE_SUBJECTS,
	isPerformanceControlSubject,
	type performanceControlSubjects,
} from "@carlnotes/contracts/inspections"
import { readSymbolLines } from "./inspectionFindingFingerprint"
import { collectPerformanceCallPaths } from "./inspectionReadDependencies"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { isPerformanceControlPath } from "./inspectionStaticChecks"
import { readSnapshotSource } from "./readAvailableSource"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import { redactInspectionSecretValues } from "./secretValues"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the snapshot that a finding is checked against. a file may be a masked copy that keeps the lines of the map's file
export type SnapshotEvidence = {
	snapshotFiles: Map<string, string>
	mapFilesByPath: ReadonlyMap<string, InspectionRepositoryMapFile>
}

// the files of each repository map by path. every finding of a snapshot shares one index
const mapFilesByPathOfMap = new WeakMap<InspectionRepositoryMap, ReadonlyMap<string, InspectionRepositoryMapFile>>()

/**
 * Returns a snapshot with the files of its repository map by path. The map is read and indexed once for each snapshot.
 */
export async function readSnapshotEvidence(
	snapshotOptions: Parameters<typeof readSnapshotSource>[0],
): Promise<SnapshotEvidence> {
	const { map: repositoryMap } = await readSnapshotSource(snapshotOptions)
	const mapFilesByPath =
		mapFilesByPathOfMap.get(repositoryMap) ?? new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	mapFilesByPathOfMap.set(repositoryMap, mapFilesByPath)
	return { snapshotFiles: snapshotOptions.snapshotFiles, mapFilesByPath }
}

/**
 * Returns the cited source, bounded dependency excerpts and their evidence digest.
 */
export function guidanceEvidence(
	{ snapshotFiles, mapFilesByPath }: SnapshotEvidence,
	inspectionGuidanceInput: Pick<InspectionGuidanceInput, "filePath" | "symbolName" | "startLine" | "endLine">,
): {
	digest: string
	lines: ReturnType<typeof readSymbolLines>
	dependencies: { path: string; line: number; source: string }[]
} {
	const fileText = snapshotFiles.get(inspectionGuidanceInput.filePath)
	if (fileText === undefined) {
		throw new Error("Missing evidence for inspection guidance")
	}

	// Read the cited lines at their original coordinates.
	const symbolLines = readSymbolLines({ fileText, ...inspectionGuidanceInput })

	// Expand to the enclosing declaration when available.
	const mapFile = mapFilesByPath.get(inspectionGuidanceInput.filePath)
	const symbolDeclaration = mapFile?.symbols.find(
		(declaration) => declaration.name === inspectionGuidanceInput.symbolName,
	)
	const evidenceSource = symbolDeclaration
		? fileText
				.split("\n")
				.slice(symbolDeclaration.line - 1, symbolDeclaration.endLine)
				.join("\n")
		: symbolLines.text

	// Include called implementations. A changed helper can alter an unchanged caller's diagnosis.
	const dependencySources: { path: string; line: number; source: string }[] = []
	for (const filePath of mapFile?.references ?? []) {
		const dependencyMapFile = mapFilesByPath.get(filePath)
		const fileText = snapshotFiles.get(filePath)
		if (!fileText || !dependencyMapFile) {
			continue
		}

		// Include up to six exported dependencies.
		for (const declaration of dependencyMapFile.symbols) {
			if (!declaration.exported || !evidenceSource.includes(`${declaration.name}(`) || dependencySources.length >= 6) {
				continue
			}
			dependencySources.push({
				path: filePath,
				line: declaration.line,
				source: fileText
					.split("\n")
					.slice(declaration.line - 1, Math.min(declaration.endLine, declaration.line + 79))
					.join("\n")
					.slice(0, 4000),
			})
		}
	}

	// Invalidate guidance when the declaration or its dependencies change.
	const digest = createHash("sha256")
		.update(
			JSON.stringify([
				evidenceSource,
				dependencySources.map(({ path: filePath, source: evidenceSource }) => [filePath, evidenceSource]),
			]),
		)
		.digest("hex")
	return { digest, lines: symbolLines, dependencies: dependencySources }
}

export type InspectionGuidanceInput = VerifiedInspectionFinding | RecheckableInspectionFinding

/**
 * Builds the evidence shared by guidance reuse, rechecks and independent confirmation.
 */
export function currentGuidanceEvidence(
	snapshotEvidence: SnapshotEvidence,
	inspectionGuidanceInput: InspectionGuidanceInput,
): ReturnType<typeof guidanceEvidence> & { inspectionGuidanceEvidence?: unknown; quotedControlPaths: string[] } {
	const { snapshotFiles } = snapshotEvidence
	const {
		lines: symbolLines,
		digest: primaryDigest,
		dependencies: dependencyEvidence,
	} = guidanceEvidence(snapshotEvidence, inspectionGuidanceInput)
	// Bind prepared advice to every cited site and applicable policy, including unchanged callers.
	const storedInspectionFindingEvidence = inspectionGuidanceInput.qualityEvidence
	const allCitedSites = storedInspectionFindingEvidence?.sites.map(({ path: filePath, line: lineNumber }) => ({
		path: filePath,
		line: lineNumber,
		source: snapshotFiles
			.get(filePath)
			?.split("\n")
			.slice(Math.max(0, lineNumber - 4), lineNumber + 3)
			.join("\n")
			.slice(0, 1200),
	}))

	// Bind caller, dependency and deployment evidence to the same decision.
	const inspectionSubject = FINDING_TYPE_SUBJECTS[inspectionGuidanceInput.findingType]
	const shouldCollectPerformanceControlEvidence = isPerformanceControlSubject(inspectionSubject)
	const performanceControlEvidence = shouldCollectPerformanceControlEvidence
		? collectPerformanceControlEvidence(snapshotEvidence, inspectionGuidanceInput, inspectionSubject)
		: []
	// Include rules that govern a cited site.
	const applicableRulebookEntries =
		storedInspectionFindingEvidence && !shouldCollectPerformanceControlEvidence
			? readInspectionRulebook(snapshotFiles).filter(
					(rulebookEntry) =>
						!rulebookEntry.scope ||
						allCitedSites?.some((evidenceSite) => evidenceSite.path.startsWith(`${rulebookEntry.scope}/`)),
				)
			: undefined
	const inspectionGuidanceEvidence = shouldCollectPerformanceControlEvidence
		? {
				sites: allCitedSites,
				controls: performanceControlEvidence.filter((controlEvidence) => controlEvidence.source),
				subject: inspectionSubject,
				findingType: inspectionGuidanceInput.findingType,
			}
		: storedInspectionFindingEvidence
			? { ...storedInspectionFindingEvidence, sites: allCitedSites, rules: applicableRulebookEntries?.slice(0, 12) }
			: undefined

	// Bind the digest to the cited sites, governing rules and mechanism.
	const digest = inspectionGuidanceEvidence
		? createHash("sha256")
				.update(
					JSON.stringify([
						primaryDigest,
						...(shouldCollectPerformanceControlEvidence
							? [performanceControlEvidence.map(({ path: filePath, hash: sourceHash }) => [filePath, sourceHash])]
							: []),
						inspectionGuidanceEvidence,
						applicableRulebookEntries?.map((rulebookEntry) => rulebookEntry.digest),
						inspectionGuidanceInput.mechanism,
					]),
				)
				.digest("hex")
		: primaryDigest
	return {
		lines: symbolLines,
		digest,
		dependencies: dependencyEvidence,
		inspectionGuidanceEvidence,
		quotedControlPaths: performanceControlEvidence
			.filter(({ source: evidenceSource }) => evidenceSource)
			.map(({ path: filePath }) => filePath),
	}
}

// use the snapshot's own map. limit the control excerpts by a character allowance of their own
function collectPerformanceControlEvidence(
	{ snapshotFiles, mapFilesByPath }: SnapshotEvidence,
	inspectionGuidanceInput: InspectionGuidanceInput,
	inspectionSubject: (typeof performanceControlSubjects)[number],
): { path: string; hash?: string; source?: string }[] {
	const performanceControlEvidence: { path: string; hash?: string; source?: string }[] = []
	const controlPaths = collectPerformanceCallPaths(
		[
			inspectionGuidanceInput.filePath,
			...(inspectionGuidanceInput.qualityEvidence?.sites ?? []).map((evidenceSite) => evidenceSite.path),
		],
		mapFilesByPath,
	)
	for (const filePath of mapFilesByPath.keys()) {
		if (isPerformanceControlPath(filePath, inspectionSubject, snapshotFiles.get(filePath))) {
			controlPaths.add(filePath)
		}
	}

	// Hash the full evidence before limiting the excerpt.
	let remainingCharacters = 24000
	for (const controlPath of controlPaths) {
		// Mask the portion that fits the remaining allowance.
		const controlExcerpt =
			remainingCharacters > 0
				? redactInspectionSecretValues("performance", snapshotFiles.get(controlPath) ?? "")
						.split("\n")
						// Prioritize lines that describe performance controls.
						.filter(
							(controlLine) =>
								/budget|reserv|cost|token|deadline|timeout|signal|abort|heartbe|checkpoint|resume|cach|compact|truncat|limit|retry|semaphore|recover|backoff|parallel|concurr|slots|queue|worker|demand|scal|alert|drain|deploy|grace|replica|service/i.test(
									controlLine,
								) || controlLine.includes(inspectionGuidanceInput.symbolName),
						)
						.join("\n")
						.slice(0, Math.min(remainingCharacters, 2800))
				: undefined
		// Deduct the excerpt from the evidence allowance.
		if (controlExcerpt) {
			remainingCharacters -= controlExcerpt.length
		}
		// Record the evidence for this file.
		performanceControlEvidence.push({
			path: controlPath,
			hash: mapFilesByPath.get(controlPath)?.hash,
			source: controlExcerpt || undefined,
		})
	}

	return performanceControlEvidence
}
