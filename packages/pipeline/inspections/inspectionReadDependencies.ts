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
import { isPerformanceControlPath } from "./inspectionStaticChecks"
import { collectPerformanceCandidates } from "./performanceCandidates"

/**
 * Adds the files that each selected file imports, such as the middleware a calling route applies, so an incremental
 * Security read sees the controls on a changed path. Returns null if they do not fit in the remaining bytes.
 */
export function expandSecurityReadPaths(
	repositoryMap: InspectionRepositoryMap,
	selectedPaths: string[],
	remainingBytes: number,
	snapshotFiles?: Map<string, string>,
): string[] | null {
	// Resolve imports against the pinned map.
	const filesByPath = new Map(repositoryMap.files.map((mapFile) => [mapFile.path, mapFile]))
	const expandedPaths = new Set(selectedPaths)
	let remainingSelectionBytes = remainingBytes

	// Include the sender of a queued payload even when it uses a different language.
	const requiredPaths = snapshotFiles
		? securityJobPaths(snapshotFiles, repositoryMap, selectedPaths)
		: new Set<string>()
	for (const filePath of selectedPaths) {
		for (const referencedPath of filesByPath.get(filePath)?.references ?? []) {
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

function dispatchKeys(fileText: string, handlerModules: Set<string | undefined>): string[] {
	const handlerNames = new Set<string>()
	const handlerImports = fileText.matchAll(
		/^[ \t]*from[ \t]+([\w.]+)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\s#;()][^\n#;()]*))/gm,
	)
	for (const [, moduleName, parenthesizedImports, inlineImports] of handlerImports) {
		if (!moduleName || !handlerModules.has(moduleName.split(".").at(-1))) {
			continue
		}
		// Resolve each local name in a grouped or aliased import.
		const importedNames = (parenthesizedImports ?? inlineImports ?? "").replace(/#[^\n]*/g, "")
		for (const importedName of importedNames.split(",")) {
			const handlerImport = /^\s*(\w+)(?:\s+as\s+(\w+))?\s*$/.exec(importedName)
			const localName = handlerImport?.[2] ?? handlerImport?.[1]
			// Use the name that the dispatcher can actually call.
			if (localName) {
				handlerNames.add(localName)
			}
		}
	}
	// Resolve only literal dispatch keys and named imports.
	const jobKeys: string[] = []
	for (const [, jobKey, registeredHandler] of fileText.matchAll(/["']([\w.-]+)["']\s*:\s*(\w+)/g)) {
		if (jobKey && registeredHandler && handlerNames.has(registeredHandler)) {
			jobKeys.push(jobKey)
		}
	}
	return jobKeys
}

function securityJobPaths(
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
	selectedPaths: string[],
): Set<string> {
	const requiredPaths = new Set<string>()
	const handlerModules = new Set(
		selectedPaths
			.filter((filePath) => filePath.endsWith(".py"))
			.map((filePath) => filePath.split("/").at(-1)?.slice(0, -3)),
	)
	if (!handlerModules.size) {
		return requiredPaths
	}
	// Trace a Python callback to its dispatcher without loading a module.
	const jobKeys = new Set<string>()
	for (const [filePath, fileText] of snapshotFiles) {
		if (!filePath.endsWith(".py")) {
			continue
		}
		// Record only dispatchers that use the changed handler.
		for (const jobKey of dispatchKeys(fileText, handlerModules)) {
			requiredPaths.add(filePath)
			jobKeys.add(jobKey)
		}
	}
	// Include producer code and its direct database or queue adapter.
	for (const mapFile of repositoryMap.files) {
		const producerText = snapshotFiles.get(mapFile.path) ?? ""
		const dispatchCalls = producerText.matchAll(
			/\b(?:enqueue\w*|addJob|publish|dispatch|sendTask)\s*\(\s*["']([\w.-]+)["']/gi,
		)
		if (!Array.from(dispatchCalls).some(([, jobKey]) => jobKey && jobKeys.has(jobKey))) {
			continue
		}
		// Include the matched producer and adapter.
		requiredPaths.add(mapFile.path)
		for (const filePath of mapFile.references) {
			requiredPaths.add(filePath)
		}
	}
	return requiredPaths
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

function consumerExcerpt(
	mapFile: InspectionRepositoryMapFile,
	fileText: string,
	queueHashes: Set<string>,
	resolvedQueueHashes: Set<string>,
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
	// Retain the worker import and original line numbers.
	if (needsWholeFile) {
		return fileText
	}
	if (!visibleLines.size) {
		return
	}
	// Preserve source line numbers around the selected excerpt.
	return fileLines
		.map((sourceLine, i) => (visibleLines.has(i + 1) || /^import\s+.*\bWorker\b/.test(sourceLine) ? sourceLine : ""))
		.join("\n")
}

function consumerEvidence(
	snapshotFiles: Map<string, string>,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
	queueHashes: Set<string>,
): Map<string, string> | null {
	const resolvedQueueHashes = new Set<string>()
	const consumerExcerpts = new Map<string, string>()
	if (!queueHashes.size) {
		return consumerExcerpts
	}
	// Keep every matching consumer within the existing incremental byte allowance.
	for (const mapFile of filesByPath.values()) {
		const fileText = snapshotFiles.get(mapFile.path) ?? ""
		const consumerSource = consumerExcerpt(mapFile, fileText, queueHashes, resolvedQueueHashes)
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
	const relatedPaths = new Set(startingPaths)
	for (const direction of ["callers", "references"] as const) {
		// Each pass follows one direction across both revisions, including removed edges.
		for (const filePath of relatedPaths) {
			for (const mapFile of [filesByPath.get(filePath), previousFilesByPath?.get(filePath)]) {
				// Include related paths within the same selection.
				for (const relatedPath of mapFile?.[direction] ?? []) {
					relatedPaths.add(relatedPath)
				}
			}
		}
	}
	return relatedPaths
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

	// Revisit all operations when a shared control changes.
	const relatedPaths = new Set<string>()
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
			if (!previousFile || !/\.(?:jsonc?|ya?ml|toml)$/i.test(filePath)) {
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
	const consumerExcerpts = consumerEvidence(snapshotFiles, filesByPath, queueHashes)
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
