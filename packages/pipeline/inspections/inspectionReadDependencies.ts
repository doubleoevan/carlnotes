import { type InspectionSubject, performanceControlSubjects } from "@carlnotes/contracts/inspections"
import type { decideInspectionRead, InspectionReadDecision } from "./inspectionReadDecision"
import {
	type InspectionRepositoryMap,
	type InspectionRepositoryMapFile,
	queueIdentity,
	type StoredInspectionMap,
	type StoredInspectionMapFile,
} from "./inspectionRepositoryMap"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import { isPerformanceControlPath, SETTINGS_PATH_PATTERN } from "./inspectionStaticChecks"
import { collectPerformanceCandidates, isWorkerDispatch } from "./performanceCandidates"
import { listFollowedReferences } from "./phpRouteList"
import { findHandlerPathsToSkip, securityJobPaths } from "./pythonJobDispatch"

/**
 * Adds the files that each selected file imports, such as the middleware a calling route applies, so an incremental
 * Security read sees the controls on a changed path. Returns null if they do not fit in the remaining bytes.
 */
export function expandSecurityReadPaths(
	repositoryMap: InspectionRepositoryMap,
	selectedPaths: string[],
	remainingBytes: number,
	previous?: StoredInspectionMap,
): string[] | null {
	// Resolve imports against the pinned map.
	const filesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	const expandedPaths = new Set(selectedPaths)
	let remainingSelectionBytes = remainingBytes

	// Include the sender of a queued payload even when it uses a different language.
	const requiredPaths = securityJobPaths(repositoryMap, expandedPaths)
	// Follow controls in the dispatcher, excluding sibling handlers only used by another job.
	const previousHashes = new Map(previous?.files.map((file) => [file.path, file.hash]))
	for (const filePath of selectedPaths) {
		const file = filesByPath.get(filePath)
		const isFileChanged = file?.hash !== previousHashes.get(filePath)
		const handlerPathsToSkip = findHandlerPathsToSkip(file, previousHashes.get(filePath), expandedPaths)
		// Keep imports unless the unchanged dispatcher proves they belong to a different job.
		for (const referencedPath of listFollowedReferences({
			mapFile: file,
			isFileChanged,
			reachedPaths: expandedPaths,
		})) {
			if (handlerPathsToSkip?.has(referencedPath)) {
				continue
			}
			requiredPaths.add(referencedPath)
		}
	}
	// Consume the remaining allowance once per additional path.
	for (const requiredPath of requiredPaths) {
		const mapFile = filesByPath.get(requiredPath)
		if (!mapFile || expandedPaths.has(requiredPath)) {
			continue
		}
		// Escalate if the required evidence cannot fit.
		remainingSelectionBytes -= mapFile.bytes
		if (remainingSelectionBytes < 0) {
			return null
		}
		expandedPaths.add(requiredPath)
	}
	return [...expandedPaths]
}

// Follow a changed queue watch to the consumer that owns it even if no import joins them.
function findChangedQueueHashes(
	changedPaths: Set<string>,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
	previousFilesByPath: Map<string, StoredInspectionMapFile>,
): Set<string> | null {
	const changedQueueHashes = new Set<string>()
	for (const filePath of changedPaths) {
		const previousWatches = previousFilesByPath.get(filePath)?.watchedQueues
		const currentWatches = filesByPath.get(filePath)?.watchedQueues
		if (!previousWatches && !currentWatches) {
			continue
		}
		// Fall back to a wider quote when the control uses an unknown mapping.
		if (!previousWatches?.length || !currentWatches?.length) {
			return null
		}
		// Compare the literal sets symmetrically.
		for (const queueHash of [...previousWatches, ...currentWatches]) {
			if (previousWatches.includes(queueHash) !== currentWatches.includes(queueHash)) {
				changedQueueHashes.add(queueHash)
			}
		}
	}
	return changedQueueHashes
}

// Preserve the declarations and queue names of statically proven dispatches in this consumer's file.
// Keep the original line numbers. The workerQueue observation holds the handler, duration and slot evidence.
function dispatchExcerpts(
	mapFile: InspectionRepositoryMapFile,
	lines: string[],
	dispatchLines?: Set<number>,
): Map<number, string> {
	const excerpts = new Map<number, string>()
	for (const line of dispatchLines ?? []) {
		const declaration = mapFile.symbols.find((symbol) => symbol.line < line && line <= symbol.endLine)
		const source = lines[line - 1] ?? ""
		// Include only a literal registration inside the exact mapped declaration.
		const registration = source.match(/^.*?\bnew\s+(?:\w+\.)?Worker\s*\(\s*["'][\w.-]+["']/)
		if (declaration && registration) {
			excerpts.set(declaration.line, lines[declaration.line - 1] ?? "")
			excerpts.set(line, registration[0])
		}
	}
	return excerpts
}

function consumerExcerpt(
	mapFile: InspectionRepositoryMapFile,
	fileText: string,
	queueHashes: Set<string>,
	resolvedQueueHashes: Set<string>,
	dispatchLines?: Set<number>,
): string | undefined {
	const fileLines = fileText.split("\n")
	const visibleLines = new Set<number>()
	let needsWholeFile = false
	// Scan the entire text to include multiline registrations and repeated constructors on one line.
	let lineIndex = 0
	let nextLineOffset = (fileLines[0]?.length ?? 0) + 1
	for (const registration of fileText.matchAll(/\bnew\s+(?:\w+\.)?Worker\s*\(\s*["']([\w.-]+)["']/g)) {
		const queueName = registration[1]
		if (!queueName || !queueHashes.has(queueIdentity(queueName))) {
			continue
		}
		// Advance once through the source and anchor the excerpt at the constructor.
		while (nextLineOffset <= registration.index) {
			lineIndex++
			nextLineOffset += (fileLines[lineIndex]?.length ?? 0) + 1
		}
		// Include the entire declaration and preserve the original one-based citations.
		const workerDeclaration = mapFile.symbols.find(
			(declaration) => declaration.line <= lineIndex + 1 && lineIndex + 1 <= declaration.endLine,
		)
		resolvedQueueHashes.add(queueIdentity(queueName))
		if (!workerDeclaration) {
			needsWholeFile = true
			continue
		}
		// Preserve the affected symbol.
		for (let i = workerDeclaration.line; i <= workerDeclaration.endLine; i++) {
			visibleLines.add(i)
		}
	}
	// Require a changed consumer in this same file before including any other dispatch.
	if (needsWholeFile) {
		return fileText
	}
	if (!visibleLines.size) {
		return
	}
	const registrations = dispatchExcerpts(mapFile, fileLines, dispatchLines)
	// Keep the affected consumer intact. Use the adjacent declaration instead of the generic worker import when present.
	return fileLines
		.map((sourceLine, i) =>
			visibleLines.has(i + 1) || (!registrations.size && /^import\s.*\bWorker\b/.test(sourceLine))
				? sourceLine
				: (registrations.get(i + 1) ?? ""),
		)
		.join("\n")
}

function consumerEvidence(
	snapshotFiles: Map<string, string>,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
	queueHashes: Set<string>,
	sourceCandidates: InspectionSourceRead["candidates"],
): Map<string, string> | null {
	const resolvedQueueHashes = new Set<string>()
	const consumerExcerpts = new Map<string, string>()
	if (!queueHashes.size) {
		return consumerExcerpts
	}
	// Use only dispatches the source reader resolved to two handlers, a duration and a shared slot limit.
	const dispatches = new Map<string, Set<number>>()
	for (const candidate of sourceCandidates) {
		if (isWorkerDispatch(candidate)) {
			dispatches.getOrInsertComputed(candidate.path, () => new Set()).add(candidate.line)
		}
	}
	// Keep every matching consumer within the existing incremental byte allowance.
	for (const mapFile of filesByPath.values()) {
		const fileText = snapshotFiles.get(mapFile.path) ?? ""
		const consumerSource = consumerExcerpt(
			mapFile,
			fileText,
			queueHashes,
			resolvedQueueHashes,
			dispatches.get(mapFile.path),
		)
		if (consumerSource) {
			consumerExcerpts.set(mapFile.path, consumerSource)
		}
	}
	// Escalate unresolved queue names.
	return resolvedQueueHashes.size === queueHashes.size ? consumerExcerpts : null
}

/**
 * Follows callers and their helpers without returning through common dependencies to unrelated entry points.
 */
export function collectPerformanceCallPaths(
	startingPaths: Iterable<string>,
	filesByPath: ReadonlyMap<string, StoredInspectionMapFile>,
	previousFilesByPath?: ReadonlyMap<string, StoredInspectionMapFile>,
): Set<string> {
	const startingPathSet = new Set(startingPaths)
	const relatedPaths = new Set(startingPathSet)
	for (const direction of ["callers", "references"] as const) {
		// Each pass follows one direction across both revisions, including removed edges.
		const reachedPaths = new Set(relatedPaths)
		for (const filePath of relatedPaths) {
			for (const mapFile of [filesByPath.get(filePath), previousFilesByPath?.get(filePath)]) {
				// Leave a route list's unrelated controllers out.
				const followedPaths =
					direction === "callers"
						? (mapFile?.callers ?? [])
						: listFollowedReferences({ mapFile, isFileChanged: startingPathSet.has(filePath), reachedPaths })
				// Include related paths within the same selection.
				for (const relatedPath of followedPaths) {
					relatedPaths.add(relatedPath)
				}
			}
		}
	}
	return relatedPaths
}

// Follow a changed query to the loops that run it. A loop can call it through an interface, and no edge of the map
// joins the interface to the class behind it.
function collectQueryCallers(
	sourceCandidates: InspectionSourceRead["candidates"],
	changedFilePaths: ReadonlySet<string>,
): Set<string> {
	const queryCandidates = sourceCandidates.filter(({ queryPath }) => queryPath && changedFilePaths.has(queryPath))
	return new Set(queryCandidates.map((queryCandidate) => queryCandidate.path))
}

/**
 * Adds the calls, workers and policies affected by a change or returns null when they exceed the allowance.
 */
export function expandPerformanceReadPaths(
	snapshotFiles: Map<string, string>,
	{ map: currentMap, candidates: sourceCandidates }: Pick<InspectionSourceRead, "map" | "candidates">,
	previousMap: StoredInspectionMap | undefined,
	readDecision: Pick<ReturnType<typeof decideInspectionRead>, "paths" | "removed" | "remainingBytes" | "excerpts">,
): string[] | null {
	// Follow both revisions to find callers of a removed control.
	const previousEntries = new Map(previousMap?.files.map((mapFile) => [mapFile.path, mapFile]))
	const filesByPath = new Map(currentMap.files.map((mapFile) => [mapFile.path, mapFile]))
	// Expand from changed paths only.
	const changedFilePaths = new Set([
		...readDecision.paths.filter(
			(filePath) => !previousMap || filesByPath.get(filePath)?.hash !== previousEntries.get(filePath)?.hash,
		),
		...readDecision.removed,
	])
	const reachablePaths = collectPerformanceCallPaths(changedFilePaths, filesByPath, previousEntries)
	const inspectionFindingCandidatePathsBySubject = new Map<InspectionSubject, Set<string>>(
		performanceControlSubjects.map((inspectionSubject) => [inspectionSubject, new Set<string>()]),
	)
	collectPerformanceCandidates({
		sourceCandidates,
		repositoryMap: currentMap,
		candidatePathsBySubject: inspectionFindingCandidatePathsBySubject,
	})

	// Revisit the loops that run a changed query, and all operations when a shared control changes.
	const relatedPaths = collectQueryCallers(sourceCandidates, changedFilePaths)
	for (const inspectionSubject of performanceControlSubjects) {
		const inspectionFindingCandidatePaths = inspectionFindingCandidatePathsBySubject.get(inspectionSubject)
		if (!inspectionFindingCandidatePaths?.size) {
			continue
		}
		const performanceControlPaths = [...filesByPath.keys()].filter((filePath) =>
			isPerformanceControlPath(filePath, inspectionSubject, snapshotFiles.get(filePath)),
		)
		const hasChangedPerformanceControl = [...changedFilePaths].some((filePath) => {
			if (isPerformanceControlPath(filePath, inspectionSubject, snapshotFiles.get(filePath))) {
				return true
			}
			// Treat configuration from maps without an earlier classification conservatively.
			const previousFile = previousEntries.get(filePath)
			if (!previousFile || !SETTINGS_PATH_PATTERN.test(filePath)) {
				return false
			}
			return previousFile.performanceControls?.includes(inspectionSubject) ?? true
		})
		// Limit an ordinary edit to the operations it can reach.
		const affectedPaths = hasChangedPerformanceControl
			? [...inspectionFindingCandidatePaths]
			: [...inspectionFindingCandidatePaths].filter((filePath) => reachablePaths.has(filePath))
		if (!affectedPaths.length) {
			continue
		}
		// Follow callers across the old and new maps.
		for (const filePath of collectPerformanceCallPaths(affectedPaths, filesByPath, previousEntries)) {
			relatedPaths.add(filePath)
		}
		// Include the control’s deployment settings.
		for (const controlPath of performanceControlPaths) {
			relatedPaths.add(controlPath)
		}
	}

	// Check cross-file registrations that have no source import.
	const queueHashes = findChangedQueueHashes(changedFilePaths, filesByPath, previousEntries)
	if (!queueHashes) {
		return null
	}
	// Resolve the affected queue registrations.
	const consumerExcerpts = consumerEvidence(snapshotFiles, filesByPath, queueHashes, sourceCandidates)
	if (!consumerExcerpts) {
		return null
	}
	return includeConsumerEvidence(currentMap, readDecision, relatedPaths, consumerExcerpts)
}

function includeConsumerEvidence(
	currentMap: InspectionRepositoryMap,
	readDecision: Pick<InspectionReadDecision, "paths" | "remainingBytes" | "excerpts">,
	relatedPaths: Set<string>,
	consumerExcerpts: Map<string, string>,
): string[] | null {
	// Request a full estimate when any mandatory declaration exceeds the allowance.
	const selectedPaths = new Set(readDecision.paths)
	const additionalFiles = currentMap.files.filter(
		(mapFile) => relatedPaths.has(mapFile.path) && !selectedPaths.has(mapFile.path),
	)
	if (additionalFiles.reduce((byteCount, mapFile) => byteCount + mapFile.bytes, 0) > readDecision.remainingBytes) {
		return null
	}
	// Debit whole files before any limited excerpts.
	let remainingBytes = readDecision.remainingBytes
	for (const mapFile of additionalFiles) {
		remainingBytes -= mapFile.bytes
		selectedPaths.add(mapFile.path)
	}
	// Expose a registration excerpt only if its file was outside the ordinary read.
	for (const [filePath, fileText] of consumerExcerpts) {
		if (selectedPaths.has(filePath)) {
			consumerExcerpts.delete(filePath)
			continue
		}
		// Require a new quote for evidence beyond the allowance.
		remainingBytes -= Buffer.byteLength(fileText)
		if (remainingBytes < 0) {
			return null
		}
		selectedPaths.add(filePath)
	}
	// Keep evidence private to this process.
	if (consumerExcerpts.size) {
		readDecision.excerpts = consumerExcerpts
	}
	return [...selectedPaths]
}
