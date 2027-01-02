import { DAY_MS } from "@carlnotes/contracts/time"
import { toInspectionReadNeighbors } from "./inspectionReadNeighbors"
import {
	type InspectionRepositoryMap,
	type InspectionRepositoryMapFile,
	listPathsWithChangedImports,
	type StoredInspectionMap,
} from "./inspectionRepositoryMap"

// how long a full read counts. the first Inspection after that reads every file again
export const FULL_READ_LIFETIME_MS = 90 * DAY_MS

type InspectionReadBaseline = {
	// the version of the file notes that the last read left, or nothing for a read without file notes
	fileNoteVersion?: number
	selection: string
	rules: string
	lastFullAt: string
	map: StoredInspectionMap
}
type InspectionReadInput = {
	// compare current and previous inputs
	previous?: InspectionReadBaseline
	policyAdditions?: ReadonlySet<string>
	unreadPaths?: ReadonlySet<string>
	current: InspectionRepositoryMap
	selection: string
	rules: string
	// whether the read has the notes of every file, so that a neighbor costs no reading
	usesFileNotes?: boolean
	// whether the read was confirmed as a full one because its neighbors did not fit
	isFullForCoverage?: boolean
	// track the reasons for a full read
	first: boolean
	ownerFull?: boolean
	isAncestor: boolean
	now: Date
}
type InspectionReadReason = "first" | "owner" | "selection" | "rules" | "baseline" | "age" | "change" | "coverage"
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
	before: StoredInspectionMap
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
	previousMap: StoredInspectionMap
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
	previous: StoredInspectionMap
	current: InspectionRepositoryMap
	changed: Set<string>
	removed: string[]
	policyPaths: string[]
	usesFileNotes: boolean
	// whether the last read left file notes, so that this read stays incremental on a model without them too
	hasFileNotes: boolean
	currentBytes: number
}

// expand edits in both directions without charging already selected files to the allowance
function expandInspectionReadNeighborhood(neighborhoodOptions: NeighborhoodOptions): {
	paths: string[]
	uncoveredNeighborPaths: string[]
	remainingBytes: number
} {
	const { previous, current, changed, removed, policyPaths, usesFileNotes, hasFileNotes, currentBytes } =
		neighborhoodOptions
	// limit what the ordinary finder has to read. with the notes of every file, only the judges of a direct neighbor see
	// the change, and every neighbor fits
	const neighborByteLimit = usesFileNotes ? currentBytes : Math.min(Math.floor(currentBytes / 10), 2 * 1024 * 1024)
	const neighborPaths = toInspectionReadNeighbors({
		previousMap: previous,
		currentMap: current,
		seedPaths: [...changed, ...removed],
		isFirstEdgeOnly: usesFileNotes,
	})
	for (const filePath of usesFileNotes ? listPathsWithChangedImports(previous, current) : []) {
		neighborPaths.add(filePath)
	}
	// Visit every path once, prioritizing entry points. A skipped edge requires an explicit full-read decision.
	const paths = new Set([...changed, ...policyPaths])
	const uncoveredNeighborPaths: string[] = []
	const priority = (mapFile: InspectionRepositoryMapFile): number =>
		Number(Boolean(mapFile.routes.length || mapFile.jobs.length))
	// order adjacent files by priority
	const unchangedAdjacentFiles = current.files
		.filter((mapFile) => neighborPaths.has(mapFile.path) && !paths.has(mapFile.path))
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
	// after a read with file notes, take the direct neighbors of any size if the wider neighborhood doesn't fit. the
	// earlier model would take the same files, so a new model is no reason for a full read
	if (uncoveredNeighborPaths.length && hasFileNotes) {
		return expandInspectionReadNeighborhood({ ...neighborhoodOptions, usesFileNotes: true })
	}
	// return the bytes that are left for the evidence of the ordinary finder
	const evidenceByteLimit = hasFileNotes ? currentBytes : neighborByteLimit
	return { paths: [...paths], uncoveredNeighborPaths, remainingBytes: evidenceByteLimit - additionalNeighborBytes }
}

/**
 * Returns the read mode and required evidence from complete, filtered manifests.
 */
export function decideInspectionRead(readInput: InspectionReadInput): InspectionReadDecision {
	// measure the current repository
	const { previous, current } = readInput
	const size = (map: StoredInspectionMap): number => map.files.reduce((sum, file) => sum + file.bytes, 0)
	const bytes = size(current)
	// reject an empty snapshot
	if (!bytes) {
		throw new Error("Empty inspection selection")
	}
	// compare sizes and select the read scope
	// Exclude paths still present outside the selection through unreadPaths. Preserve actual deletions.
	const prior: StoredInspectionMap = previous?.map ?? { ...current, files: [] }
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
	// widen an incremental read to the neighbors of its changed and removed files. a full read reads every file
	const { paths, uncoveredNeighborPaths, remainingBytes } = reasons.length
		? { paths: [], uncoveredNeighborPaths: [], remainingBytes: 0 }
		: expandInspectionReadNeighborhood({
				previous: prior,
				current,
				changed: change.changed,
				removed: change.removed,
				policyPaths: addedPaths,
				usesFileNotes: readInput.usesFileNotes ?? false,
				hasFileNotes: !!previous?.fileNoteVersion,
				currentBytes: bytes,
			})
	if (!reasons.length && (uncoveredNeighborPaths.length || readInput.isFullForCoverage)) {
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

function readReasons(
	readInput: InspectionReadInput,
	prior: StoredInspectionMap,
	changedBytes: number,
	totalBytes: number,
): InspectionReadReason[] {
	// collect reasons for a full read
	const { previous, first, ownerFull, selection, rules, now } = readInput
	const reasons: InspectionReadReason[] = []
	if (first) {
		reasons.push("first")
	}
	// honor the owner’s request
	if (ownerFull) {
		reasons.push("owner")
	}
	// detect a changed selection. after a read with file notes, a small read adds the newly selected files on every model
	if (previous && previous.selection !== selection && !previous.fileNoteVersion) {
		reasons.push("selection")
	}
	// detect changed rules. the rules are the app's own, and for Code Quality also the list of the repository's guides
	if (previous && previous.rules !== rules) {
		reasons.push("rules")
	}
	// reject an unusable baseline
	if (!first && !canUseBaseline(readInput, prior)) {
		reasons.push("baseline")
	}
	// check the baseline age
	if (previous && now.getTime() - Date.parse(previous.lastFullAt) >= FULL_READ_LIFETIME_MS) {
		reasons.push("age")
	}
	// check the size of the change
	if (previous && changedBytes * 10 > totalBytes * 3) {
		reasons.push("change")
	}
	return reasons
}
// require a compatible ancestor snapshot
function canUseBaseline(readInput: InspectionReadInput, previousMap: StoredInspectionMap): boolean {
	return (
		!!readInput.previous &&
		readInput.isAncestor &&
		previousMap.version === readInput.current.version &&
		Number.isFinite(Date.parse(readInput.previous.lastFullAt))
	)
}
