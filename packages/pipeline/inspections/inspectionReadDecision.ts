import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"

type InspectionReadBaseline = {
	selection: string
	rules: string
	alias: string
	lastFullAt: string
	map: InspectionRepositoryMap
}
type InspectionReadInput = {
	// compare current and previous inputs
	previous?: InspectionReadBaseline
	policyAdditions?: ReadonlySet<string>
	unreadPaths?: ReadonlySet<string>
	current: InspectionRepositoryMap
	selection: string
	rules: string
	alias: string
	// track the reason for a full read
	first: boolean
	ownerFull?: boolean
	isAncestor: boolean
	now: Date
}
type InspectionReadReason = "first" | "owner" | "selection" | "baseline" | "model" | "age" | "change" | "coverage"
// describe the selected read and byte counts
export type InspectionReadDecision = {
	mode: "full" | "incremental"
	reasons: InspectionReadReason[]
	changedBytes: number
	totalBytes: number
	// list selected, removed and uncovered paths
	paths: string[]
	removed: string[]
	uncoveredNeighborPaths: string[]
	remainingBytes: number
	excerpts?: Map<string, string>
}

type ChangedPathsOptions = Pick<InspectionReadInput, "current" | "unreadPaths" | "policyAdditions"> & {
	before: InspectionRepositoryMap
}

// pair exact renames once, even when several files have identical contents
function changedPaths({ before, current, unreadPaths, policyAdditions }: ChangedPathsOptions): {
	bytes: number
	changed: Set<string>
	removed: string[]
} {
	// index previous files and initialize change totals
	const remainingPreviousFiles = new Map(before.files.map((mapFile) => [mapFile.path, mapFile]))
	const changed = new Set<string>()
	const addedFiles: InspectionRepositoryMapFile[] = []
	let bytes = 0
	for (const mapFile of current.files) {
		// match each path and remove it from the previous map
		const previousFile = remainingPreviousFiles.get(mapFile.path)
		remainingPreviousFiles.delete(mapFile.path)
		if (previousFile?.hash === mapFile.hash) {
			continue
		}
		// count replacements and collect additions
		changed.add(mapFile.path)
		if (previousFile) {
			bytes += Math.max(previousFile.bytes, mapFile.bytes)
		} else {
			addedFiles.push(mapFile)
		}
	}
	// exclude unread files still present in the pinned tree from deletions and rename matching.
	for (const path of unreadPaths ?? []) {
		remainingPreviousFiles.delete(path)
	}
	// count deleted bytes and pair identical additions at most once
	const removedCountsByHash = new Map<string, number>()
	for (const mapFile of remainingPreviousFiles.values()) {
		bytes += mapFile.bytes
		removedCountsByHash.set(mapFile.hash, (removedCountsByHash.get(mapFile.hash) ?? 0) + 1)
	}
	// add only genuine repository growth.
	bytes += addedBytes({ addedFiles, removedCountsByHash, policyAdditions })
	return { bytes, changed, removed: [...remainingPreviousFiles.keys()] }
}
type AddedBytesOptions = {
	addedFiles: InspectionRepositoryMapFile[]
	removedCountsByHash: Map<string, number>
	policyAdditions?: ReadonlySet<string>
}
function addedBytes({ addedFiles, removedCountsByHash, policyAdditions }: AddedBytesOptions): number {
	let addedByteCount = 0
	// match additions to removed files by hash
	for (const addedFile of addedFiles) {
		// Leave rename matches available for genuine repository changes.
		if (policyAdditions?.has(addedFile.path)) {
			continue
		}
		// Consume one matching removal per eligible addition.
		const remainingRenameMatchCount = removedCountsByHash.get(addedFile.hash) ?? 0
		if (remainingRenameMatchCount) {
			removedCountsByHash.set(addedFile.hash, remainingRenameMatchCount - 1)
		} else {
			// Charge only a genuinely new file to the changed-byte threshold.
			addedByteCount += addedFile.bytes
		}
	}
	return addedByteCount
}

type UncoveredPolicyPathsOptions = {
	previousMap: InspectionRepositoryMap
	changed: Set<string>
	policyAdditions?: ReadonlySet<string>
}
function uncoveredPolicyPaths({ previousMap, changed, policyAdditions }: UncoveredPolicyPathsOptions): string[] {
	if (!policyAdditions?.size) {
		return []
	}
	// Separate newly covered files from changes that need dependency expansion.
	const coveredPaths = new Set(previousMap.files.map((mapFile) => mapFile.path))
	const addedPaths = [...changed].filter((filePath) => policyAdditions.has(filePath) && !coveredPaths.has(filePath))
	for (const filePath of addedPaths) {
		changed.delete(filePath)
	}
	return addedPaths
}

type NeighborhoodOptions = {
	previous: InspectionRepositoryMap
	current: InspectionRepositoryMap
	changed: Set<string>
	removed: string[]
	policyPaths: string[]
	neighborByteLimit: number
}

// expand edits in both directions without charging already selected files to the allowance
function expandInspectionReadNeighborhood({
	previous,
	current,
	changed,
	removed,
	policyPaths,
	neighborByteLimit,
}: NeighborhoodOptions): {
	paths: string[]
	uncoveredNeighborPaths: string[]
	remainingBytes: number
} {
	const files = new Map(current.files.map((file) => [file.path, file]))
	const old = new Map(previous.files.map((file) => [file.path, file]))
	const adjacent = adjacentPaths(files, old, [...changed, ...removed])
	// Visit every path once, prioritizing entry points. A skipped edge requires an explicit full-read decision.
	const paths = new Set([...changed, ...policyPaths])
	const uncoveredNeighborPaths: string[] = []
	const priority = (mapFile: InspectionRepositoryMapFile): number =>
		Number(Boolean(mapFile.routes.length || mapFile.jobs.length))
	// order adjacent files by priority
	const unchangedAdjacentFiles = current.files
		.filter((file) => adjacent.has(file.path) && !paths.has(file.path))
		.sort((a, b) => priority(b) - priority(a))
	let additionalNeighborBytes = 0
	for (const file of unchangedAdjacentFiles) {
		// record paths beyond the allowance
		if (additionalNeighborBytes + file.bytes > neighborByteLimit) {
			uncoveredNeighborPaths.push(file.path)
			continue
		}
		// include files that fit
		additionalNeighborBytes += file.bytes
		paths.add(file.path)
	}
	return { paths: [...paths], uncoveredNeighborPaths, remainingBytes: neighborByteLimit - additionalNeighborBytes }
}

/**
 * Returns the read mode and required evidence from complete, filtered manifests.
 */
export function decideInspectionRead(readInput: InspectionReadInput): InspectionReadDecision {
	// measure the current repository
	const { previous, current } = readInput
	const size = (map: InspectionRepositoryMap): number => map.files.reduce((sum, file) => sum + file.bytes, 0)
	const bytes = size(current)
	// reject an empty snapshot
	if (!bytes) {
		throw new Error("Empty inspection selection")
	}
	// compare sizes and select the read scope
	const prior = previous?.map ?? { ...current, files: [] }
	const totalBytes = Math.max(size(prior), bytes)
	const change = changedPaths({
		before: prior,
		current,
		unreadPaths: readInput.unreadPaths,
		policyAdditions: readInput.policyAdditions,
	})
	const reasons = readReasons(readInput, prior, change.bytes, totalBytes)
	// Reuse dependencies already covered by a complete read.
	const addedPaths = uncoveredPolicyPaths({
		previousMap: prior,
		changed: change.changed,
		policyAdditions: readInput.policyAdditions,
	})
	const { paths, uncoveredNeighborPaths, remainingBytes } = expandInspectionReadNeighborhood({
		previous: prior,
		current,
		changed: change.changed,
		removed: change.removed,
		policyPaths: addedPaths,
		neighborByteLimit: Math.min(Math.floor(bytes / 10), 2 * 1024 * 1024),
	})
	if (!reasons.length && uncoveredNeighborPaths.length) {
		reasons.push("coverage")
	}
	return {
		mode: reasons.length ? "full" : "incremental",
		reasons,
		changedBytes: change.bytes,
		totalBytes,
		paths: reasons.length ? current.files.map((mapFile) => mapFile.path) : paths,
		removed: change.removed,
		uncoveredNeighborPaths,
		remainingBytes,
	}
}

function adjacentPaths(
	currentFilesByPath: Map<string, InspectionRepositoryMapFile>,
	previousFilesByPath: Map<string, InspectionRepositoryMapFile>,
	seeds: string[],
): Set<string> {
	// collect neighbors from both snapshots
	const adjacent = new Set<string>()
	for (const path of seeds) {
		addEdges(adjacent, currentFilesByPath, currentFilesByPath.get(path))
		addEdges(adjacent, currentFilesByPath, previousFilesByPath.get(path))
	}
	return adjacent
}
// follow references from a known file
function addEdges(
	paths: Set<string>,
	filesByPath: Map<string, InspectionRepositoryMapFile>,
	mapFile?: InspectionRepositoryMapFile,
): void {
	if (!mapFile) {
		return
	}
	// add direct references and callers
	for (const ref of [...mapFile.references, ...mapFile.callers]) {
		paths.add(ref)
	}
	// include callers of callers for files with queries or exports
	if (mapFile.queries.length || mapFile.symbols.some((symbol) => symbol.exported)) {
		for (const caller of mapFile.callers) {
			addCallers(paths, filesByPath.get(caller))
		}
	}
}
// add the next level of callers
function addCallers(paths: Set<string>, mapFile?: InspectionRepositoryMapFile): void {
	for (const path of mapFile?.callers ?? []) {
		paths.add(path)
	}
}
function readReasons(
	readInput: InspectionReadInput,
	prior: InspectionRepositoryMap,
	changedBytes: number,
	totalBytes: number,
): InspectionReadReason[] {
	// collect reasons for a full read
	const { previous, first, ownerFull, selection, rules, alias, now } = readInput
	const reasons: InspectionReadReason[] = []
	if (first) {
		reasons.push("first")
	}
	// honor the owner’s request
	if (ownerFull) {
		reasons.push("owner")
	}
	// detect changes to the selection or rules
	if (previous && (previous.selection !== selection || previous.rules !== rules)) {
		reasons.push("selection")
	}
	// reject an unusable baseline
	if (!first && !canUseBaseline(readInput, prior)) {
		reasons.push("baseline")
	}
	// check the model and baseline age
	if (previous && alias !== previous.alias) {
		reasons.push("model")
	}
	if (previous && now.getTime() - Date.parse(previous.lastFullAt) >= 90 * 86400000) {
		reasons.push("age")
	}
	// check the size of the change
	if (previous && changedBytes * 10 > totalBytes * 3) {
		reasons.push("change")
	}
	return reasons
}
// require a compatible ancestor snapshot
function canUseBaseline(readInput: InspectionReadInput, previousMap: InspectionRepositoryMap): boolean {
	return (
		!!readInput.previous &&
		readInput.isAncestor &&
		previousMap.version === readInput.current.version &&
		Number.isFinite(Date.parse(readInput.previous.lastFullAt))
	)
}
