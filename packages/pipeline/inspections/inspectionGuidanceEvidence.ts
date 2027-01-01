import { createHash } from "node:crypto"
import {
	FINDING_TYPE_SUBJECTS,
	isPerformanceControlSubject,
	type performanceControlSubjects,
} from "@carlnotes/contracts/inspections"
import type { SourceReaderCandidate } from "@carlnotes/contracts/sourceReader"
import { readSymbolLines } from "./inspectionFindingFingerprint"
import { collectPerformanceCallPaths } from "./inspectionReadDependencies"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { isPerformanceControlPath, SETTINGS_PATH_PATTERN } from "./inspectionStaticChecks"
import { isWorkerDispatch } from "./performanceCandidates"
import { readSnapshotSource } from "./readAvailableSource"
import { redactInspectionSecretValues } from "./secretValues"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the snapshot that a finding is checked against. a file may be a masked copy that keeps the lines of the map's file
export type SnapshotEvidence = {
	snapshotFiles: Map<string, string>
	mapFilesByPath: ReadonlyMap<string, InspectionRepositoryMapFile>
	workerDispatches?: ReadonlyMap<string, ReadonlyMap<number, string>>
}

// the files of each repository map by path. every finding of a snapshot shares one index
const snapshotIndexes = new WeakMap<InspectionRepositoryMap, Omit<SnapshotEvidence, "snapshotFiles">>()

// Keep each observation anchored to the exact registration the source reader matched.
function indexWorkerDispatches(candidates: readonly SourceReaderCandidate[]): Map<string, Map<number, string>> {
	const dispatches = new Map<string, Map<number, string>>()
	for (const candidate of candidates) {
		// Leave registrations without dispatch evidence out of the index.
		if (isWorkerDispatch(candidate)) {
			dispatches.getOrInsertComputed(candidate.path, () => new Map()).set(candidate.line, candidate.checkObservation)
		}
	}
	return dispatches
}

/**
 * Returns a snapshot with the files of its repository map by path. The map is read and indexed once for each snapshot.
 */
export async function readSnapshotEvidence(
	snapshotOptions: Parameters<typeof readSnapshotSource>[0],
): Promise<SnapshotEvidence> {
	const { map: repositoryMap, candidates } = await readSnapshotSource(snapshotOptions)
	const index = snapshotIndexes.getOrInsertComputed(repositoryMap, () => ({
		mapFilesByPath: new Map(repositoryMap.files.map((file) => [file.path, file])),
		workerDispatches: indexWorkerDispatches(candidates),
	}))
	return { snapshotFiles: snapshotOptions.snapshotFiles, ...index }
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

export type InspectionGuidanceInput = Pick<
	VerifiedInspectionFinding,
	| "filePath"
	| "symbolName"
	| "startLine"
	| "endLine"
	| "findingType"
	| "mechanism"
	| "qualityEvidence"
	| "fixGuidance"
	| "securityProof"
	| "evidenceDigest"
>

/**
 * Builds the evidence shared by guidance reuse, rechecks and independent confirmation.
 */
export function currentGuidanceEvidence(
	snapshotEvidence: SnapshotEvidence,
	inspectionGuidanceInput: InspectionGuidanceInput,
): ReturnType<typeof guidanceEvidence> & {
	inspectionGuidanceEvidence?: unknown
	quotedControlPaths: string[]
	excerpts: { path: string; source?: string; fromLine?: number }[]
} {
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
		dispatch: snapshotEvidence.workerDispatches?.get(filePath)?.get(lineNumber),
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
	// Include the first 12 guides that govern a cited site. The digest covers no other guide.
	const applicableRulebookEntries =
		storedInspectionFindingEvidence && !shouldCollectPerformanceControlEvidence
			? readInspectionRulebook(snapshotFiles)
					.filter(
						(rulebookEntry) =>
							!rulebookEntry.scope ||
							allCitedSites?.some((evidenceSite) => evidenceSite.path.startsWith(`${rulebookEntry.scope}/`)),
					)
					.slice(0, 12)
			: undefined
	const inspectionGuidanceEvidence = shouldCollectPerformanceControlEvidence
		? {
				sites: allCitedSites,
				controls: performanceControlEvidence.filter((controlEvidence) => controlEvidence.source),
				subject: inspectionSubject,
				findingType: inspectionGuidanceInput.findingType,
			}
		: storedInspectionFindingEvidence
			? { ...storedInspectionFindingEvidence, sites: allCitedSites, rules: applicableRulebookEntries }
			: undefined

	// Keep only what the check can read of each guide. Leave out the hash of the whole file and the lines of its headings.
	const readableGuides = applicableRulebookEntries?.map(({ path, scope, text, isTextTruncated, sections }) => [
		path,
		scope,
		text,
		isTextTruncated,
		sections.map((section) => section.heading),
	])

	// Bind the digest to the cited sites, governing rules and mechanism.
	const digest = inspectionGuidanceEvidence
		? createHash("sha256")
				.update(
					JSON.stringify([
						primaryDigest,
						...(shouldCollectPerformanceControlEvidence
							? [performanceControlEvidence.map(({ path: filePath, hash: sourceHash }) => [filePath, sourceHash])]
							: []),
						readableGuides ? { ...inspectionGuidanceEvidence, rules: [] } : inspectionGuidanceEvidence,
						readableGuides,
						inspectionGuidanceInput.mechanism,
					]),
				)
				.digest("hex")
		: primaryDigest
	return {
		lines: symbolLines,
		// Retain the visible spans locally so a judgment cannot cite an unseen file.
		excerpts: [
			...dependencyEvidence.map(({ path, line, source }) => ({ path, source, fromLine: line })),
			...(allCitedSites ?? []).map(({ path, line, source }) => ({ path, source, fromLine: Math.max(1, line - 3) })),
			...performanceControlEvidence.filter((row) => row.source),
		],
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
	for (const [filePath, file] of mapFilesByPath) {
		// Include non-imported watches and scaling settings in the independent worker judgment.
		const text = snapshotFiles.get(filePath)
		const hasWorkerControl =
			inspectionSubject === "capacityAndDeploys" && isWorkerControl(file, text, inspectionGuidanceInput)
		if (hasWorkerControl || isPerformanceControlPath(filePath, inspectionSubject, text)) {
			controlPaths.add(filePath)
		}
	}

	// Hash the full evidence before limiting the excerpt.
	let remainingCharacters = 24000
	for (const controlPath of controlPaths) {
		// Keep small worker files intact so a command, branch or final save survives the keyword filter.
		const text = snapshotFiles.get(controlPath) ?? ""
		const excerptLimit = Math.min(remainingCharacters, 2800)
		const shouldKeepWholeFile = inspectionSubject === "capacityAndDeploys" && text.length <= excerptLimit
		const controlExcerpt =
			remainingCharacters > 0
				? redactInspectionSecretValues("performance", text)
						.split("\n")
						// Prioritize lines that describe performance controls.
						.filter(
							(controlLine) =>
								shouldKeepWholeFile ||
								/budget|reserv|cost|token|deadline|timeout|signal|abort|heartbe|checkpoint|resume|cach|compact|truncat|limit|retry|semaphore|recover|backoff|parallel|concurr|slots|queue|worker|demand|scal|alert|drain|deploy|grace|replica|service/i.test(
									controlLine,
								) ||
								controlLine.includes(inspectionGuidanceInput.symbolName),
						)
						.join("\n")
						.slice(0, excerptLimit)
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

// Keep watch edits relevant to backlog coverage without invalidating unrelated worker isolation.
function isWorkerControl(
	file: InspectionRepositoryMapFile,
	text: string | undefined,
	finding: InspectionGuidanceInput,
): boolean {
	return (
		(finding.findingType === "unwatchedQueue" && file.watchedQueues !== undefined) ||
		(SETTINGS_PATH_PATTERN.test(file.path) && /\bqueue\.(?:waiting|active)\b/i.test(text ?? ""))
	)
}
