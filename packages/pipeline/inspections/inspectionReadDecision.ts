import { type InspectionSubject, performanceControlSubjects } from "@carlnotes/contracts/inspections"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"

import { isPerformanceControlPath, runPerformanceStaticChecks } from "./inspectionStaticChecks"

type Entry = InspectionRepositoryMap["files"][number]
type Baseline = { selection: string; rules: string; alias: string; lastFullAt: string; map: InspectionRepositoryMap }
type ReadInput = {
	previous?: Baseline
	current: InspectionRepositoryMap
	selection: string
	rules: string
	alias: string
	first: boolean
	ownerFull?: boolean
	isAncestor: boolean
	now: Date
}
type ReadReason = "first" | "owner" | "selection" | "baseline" | "model" | "age" | "change" | "coverage"
type ReadDecision = {
	mode: "full" | "incremental"
	reasons: ReadReason[]
	changedBytes: number
	totalBytes: number
	paths: string[]
	removed: string[]
	uncovered: string[]
	remainingBytes: number
}

// Pair exact renames once, even when several files have identical contents.
function changedPaths(
	before: InspectionRepositoryMap,
	current: InspectionRepositoryMap,
): { bytes: number; changed: Set<string>; removed: string[] } {
	const old = new Map(before.files.map((file) => [file.path, file]))
	const changed = new Set<string>()
	const added: Entry[] = []
	let bytes = 0
	for (const file of current.files) {
		const prior = old.get(file.path)
		old.delete(file.path)
		if (prior?.hash === file.hash) {
			continue
		}
		changed.add(file.path)
		if (prior) {
			bytes += Math.max(prior.bytes, file.bytes)
		} else {
			added.push(file)
		}
	}
	// Removed files count at their original size. An exact addition consumes one removal.
	const byHash = new Map<string, number>()
	for (const file of old.values()) {
		bytes += file.bytes
		byHash.set(file.hash, (byHash.get(file.hash) ?? 0) + 1)
	}
	for (const file of added) {
		const matches = byHash.get(file.hash) ?? 0
		if (matches) {
			byHash.set(file.hash, matches - 1)
		} else {
			bytes += file.bytes
		}
	}
	return { bytes, changed, removed: [...old.keys()] }
}

// Include the direct graph in both directions. A shared contract or query also reaches callers of its direct users.
function neighborhood(
	previous: InspectionRepositoryMap,
	current: InspectionRepositoryMap,
	changed: Set<string>,
	removed: string[],
	limit: number,
): { paths: string[]; uncovered: string[]; remainingBytes: number } {
	const files = new Map(current.files.map((file) => [file.path, file]))
	const old = new Map(previous.files.map((file) => [file.path, file]))
	const adjacent = adjacentPaths(files, old, [...changed, ...removed])
	// Visit every path once, prioritizing entry points. A skipped edge requires an explicit full-read decision.
	const paths = new Set(changed)
	const uncovered: string[] = []
	const priority = (entry: Entry): number => Number(Boolean(entry.routes.length || entry.jobs.length))
	const unchangedAdjacentFiles = current.files
		.filter((file) => adjacent.has(file.path) && !changed.has(file.path))
		.sort((a, b) => priority(b) - priority(a))
	let extra = 0
	for (const file of unchangedAdjacentFiles) {
		if (extra + file.bytes > limit) {
			uncovered.push(file.path)
			continue
		}
		extra += file.bytes
		paths.add(file.path)
	}
	return { paths: [...paths], uncovered, remainingBytes: limit - extra }
}

/** Decide from complete, filtered manifests. A missing comparison is never an empty diff. */
export function decideInspectionRead(input: ReadInput): ReadDecision {
	const { previous, current } = input
	const size = (map: InspectionRepositoryMap): number => map.files.reduce((sum, file) => sum + file.bytes, 0)
	const bytes = size(current)
	if (!bytes) {
		throw new Error("Empty inspection selection")
	}
	const prior = previous?.map ?? { ...current, files: [] }
	const totalBytes = Math.max(size(prior), bytes)
	const change = changedPaths(prior, current)
	const reasons = readReasons(input, prior, change.bytes, totalBytes)
	const { paths, uncovered, remainingBytes } = neighborhood(
		prior,
		current,
		change.changed,
		change.removed,
		Math.min(Math.floor(bytes / 10), 2 * 1024 * 1024),
	)
	if (!reasons.length && uncovered.length) {
		reasons.push("coverage")
	}
	return {
		mode: reasons.length ? "full" : "incremental",
		reasons,
		changedBytes: change.bytes,
		totalBytes,
		paths: reasons.length ? current.files.map((file) => file.path) : paths,
		removed: change.removed,
		uncovered,
		remainingBytes,
	}
}

/**
 * Adds the files that each selected file imports, such as the middleware a calling route applies, so an incremental
 * Security read sees the controls on a changed path. Returns null if they do not fit in the remaining bytes.
 */
export function expandSecurityReadPaths(
	map: InspectionRepositoryMap,
	selectedPaths: string[],
	remainingBytes: number,
): string[] | null {
	// the map's files by path, and the selection so far
	const mapFiles = new Map(map.files.map((mapFile) => [mapFile.path, mapFile]))
	const expandedPaths = new Set(selectedPaths)
	let remainingSelectionBytes = remainingBytes

	// each imported file outside the selection takes from the allowance the neighbors left
	for (const selectedPath of selectedPaths) {
		for (const referencedPath of mapFiles.get(selectedPath)?.references ?? []) {
			const referencedMapFile = mapFiles.get(referencedPath)
			if (!referencedMapFile || expandedPaths.has(referencedPath)) {
				continue
			}

			// a file that does not fit stops the expansion
			remainingSelectionBytes -= referencedMapFile.bytes
			if (remainingSelectionBytes < 0) {
				return null
			}
			expandedPaths.add(referencedPath)
		}
	}

	// the selection with every imported file
	return [...expandedPaths]
}

function adjacentPaths(files: Map<string, Entry>, old: Map<string, Entry>, seeds: string[]): Set<string> {
	const adjacent = new Set<string>()
	for (const path of seeds) {
		addEdges(adjacent, files, files.get(path))
		addEdges(adjacent, files, old.get(path))
	}
	return adjacent
}
function addEdges(paths: Set<string>, files: Map<string, Entry>, file?: Entry): void {
	if (!file) {
		return
	}
	for (const ref of [...file.references, ...file.callers]) {
		paths.add(ref)
	}
	if (file.queries.length || file.symbols.some((symbol) => symbol.exported)) {
		for (const caller of file.callers) {
			addCallers(paths, files.get(caller))
		}
	}
}
function addCallers(paths: Set<string>, file?: Entry): void {
	for (const path of file?.callers ?? []) {
		paths.add(path)
	}
}
function readReasons(
	input: ReadInput,
	prior: InspectionRepositoryMap,
	changedBytes: number,
	totalBytes: number,
): ReadReason[] {
	const { previous, first, ownerFull, selection, rules, alias, now } = input
	const reasons: ReadReason[] = []
	if (first) {
		reasons.push("first")
	}
	if (ownerFull) {
		reasons.push("owner")
	}
	if (previous && (previous.selection !== selection || previous.rules !== rules)) {
		reasons.push("selection")
	}
	if (!first && !canUseBaseline(input, prior)) {
		reasons.push("baseline")
	}
	if (previous && alias !== previous.alias) {
		reasons.push("model")
	}
	if (previous && now.getTime() - Date.parse(previous.lastFullAt) >= 90 * 86400000) {
		reasons.push("age")
	}
	if (previous && changedBytes * 10 > totalBytes * 3) {
		reasons.push("change")
	}
	return reasons
}
function canUseBaseline(input: ReadInput, prior: InspectionRepositoryMap): boolean {
	return (
		!!input.previous &&
		input.isAncestor &&
		prior.version === input.current.version &&
		Number.isFinite(Date.parse(input.previous.lastFullAt))
	)
}

/**
 * Follows callers and their helpers without returning through common dependencies to unrelated entry points.
 */
export function collectPerformanceCallPaths(
	seeds: Iterable<string>,
	entries: Map<string, Entry>,
	previous?: Map<string, Entry>,
): Set<string> {
	const paths = new Set(seeds)
	for (const direction of ["callers", "references"] as const) {
		// Each pass follows one direction across both revisions, including removed edges.
		for (const path of paths) {
			for (const entry of [entries.get(path), previous?.get(path)]) {
				for (const neighbor of entry?.[direction] ?? []) {
					paths.add(neighbor)
				}
			}
		}
	}
	return paths
}

/**
 * Adds the calls, workers and policies affected by a change or returns null when they exceed the allowance.
 */
export function expandPerformanceReadPaths(
	files: Map<string, string>,
	current: InspectionRepositoryMap,
	previous: InspectionRepositoryMap | undefined,
	decision: Pick<ReturnType<typeof decideInspectionRead>, "paths" | "removed" | "remainingBytes">,
): string[] | null {
	// follow both revisions so a removed control reaches the callers it used to protect
	const previousEntries = new Map(previous?.files.map((file) => [file.path, file]))
	const entries = new Map(current.files.map((file) => [file.path, file]))
	// start from actual edits to avoid expanding an unrelated neighbor
	const changedFilePaths = new Set([
		...decision.paths.filter((path) => !previous || entries.get(path)?.hash !== previousEntries.get(path)?.hash),
		...decision.removed,
	])
	const reachablePaths = collectPerformanceCallPaths(changedFilePaths, entries, previousEntries)
	const inspectionFindingCandidatePathsBySubject = new Map<InspectionSubject, Set<string>>(
		performanceControlSubjects.map((subject) => [subject, new Set<string>()]),
	)
	runPerformanceStaticChecks(files, current, inspectionFindingCandidatePathsBySubject)

	// revisit every operation under a changed policy and only connected operations after a source edit
	const paths = new Set<string>()
	for (const subject of performanceControlSubjects) {
		const inspectionFindingCandidatePaths = inspectionFindingCandidatePathsBySubject.get(subject)
		if (!inspectionFindingCandidatePaths?.size) {
			continue
		}
		const performanceControlPaths = [...entries.keys()].filter((path) =>
			isPerformanceControlPath(path, subject, files.get(path)),
		)
		const hasChangedPerformanceControl = [...changedFilePaths].some((path) =>
			isPerformanceControlPath(path, subject, files.get(path)),
		)
		const affectedPaths = hasChangedPerformanceControl
			? [...inspectionFindingCandidatePaths]
			: [...inspectionFindingCandidatePaths].filter((path) => reachablePaths.has(path))
		if (!affectedPaths.length) {
			continue
		}
		for (const path of collectPerformanceCallPaths(affectedPaths, entries, previousEntries)) {
			paths.add(path)
		}
		for (const path of performanceControlPaths) {
			paths.add(path)
		}
	}

	// request a full estimate if even one required file exceeds the allowance
	const selectedPaths = new Set(decision.paths)
	const additionalFiles = current.files.filter((file) => paths.has(file.path) && !selectedPaths.has(file.path))
	if (additionalFiles.reduce((sum, file) => sum + file.bytes, 0) > decision.remainingBytes) {
		return null
	}
	return [...selectedPaths, ...additionalFiles.map((file) => file.path)]
}
