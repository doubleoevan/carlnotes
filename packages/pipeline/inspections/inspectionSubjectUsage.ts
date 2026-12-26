// Store only counts and prices on the Inspection. Paths and ranges stay inside the encrypted step.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage, InspectionSubjectUsage } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { toFileLines } from "./inspectionFindingFingerprint"
import { isGuideCandidate } from "./inspectionKindFiles"
import { isRulebookPath } from "./inspectionRulebook"
import { INSPECTION_SCANNER_VERSIONS, INSPECTION_SCOPE_VERSION } from "./inspectionScopes"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"

export function emptyInspectionTurnUsage(): InspectionFindingUsage {
	return { turnCount: 0, compactionCount: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}
export const usageCounters = [
	"turnCount",
	"compactionCount",
	"inputTokens",
	"outputTokens",
	"cacheReadTokens",
	"cacheWriteTokens",
] as const
type InspectionSubjectPass = InspectionFindingPassCheckpoint

export function initializeSubjectUsage(
	findingPass: InspectionSubjectPass,
	snapshotFiles: Map<string, string>,
	scopePathsBySubject: Map<InspectionSubject, string[]>,
	candidatesBySubject?: ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>,
): void {
	// Preserve settled counters on an activity retry, including subjects completed before a shutdown.
	const findingUsage = findingPass.usage
	findingUsage.policyVersion = INSPECTION_SCOPE_VERSION
	findingUsage.bySubject ??= {}
	findingUsage.scanners ??= {}
	findingPass.subjectReads ??= {}
	findingPass.readRanges ??= []
	// Attach the scanner policy to its subject.
	for (const [inspectionSubject, scopePaths] of scopePathsBySubject) {
		const candidateCount = candidatesBySubject?.get(inspectionSubject)?.length ?? 0
		if (Object.hasOwn(INSPECTION_SCANNER_VERSIONS, inspectionSubject)) {
			findingUsage.scanners[inspectionSubject] ??= {
				version: INSPECTION_SCANNER_VERSIONS[inspectionSubject as keyof typeof INSPECTION_SCANNER_VERSIONS],
				files: snapshotFiles.size,
				hits: candidateCount,
				outcome: !candidatesBySubject ? "failed" : candidateCount ? "hits" : "empty",
			}
		}
		// Measure eligible bytes once, including a zero entry for an empty subject.
		if (findingUsage.bySubject[inspectionSubject]) {
			continue
		}
		const scopeBytes = scopePaths.reduce(
			(byteCount, filePath) => byteCount + Buffer.byteLength(snapshotFiles.get(filePath) ?? ""),
			0,
		)
		findingUsage.bySubject[inspectionSubject] = {
			coverage: scopePaths.length ? "unread" : "noEvidence",
			sharedTurns: 0,
			scopeFiles: scopePaths.length,
			scopeBytes,
			filesRead: 0,
			dollars: 0,
			findings: 0,
			...emptyInspectionTurnUsage(),
		}
	}
}

type ReadRange = NonNullable<InspectionSubjectPass["readRanges"]>[number]

/**
 * Merges overlapping line ranges without mutating a saved checkpoint.
 */
export function mergeInspectionRanges(committedRanges: ReadRange[] = [], pageRanges: ReadRange[] = []): ReadRange[] {
	const sortedRanges = [...committedRanges, ...pageRanges].sort((firstRange, secondRange) =>
		firstRange.path === secondRange.path
			? firstRange.start - secondRange.start
			: firstRange.path < secondRange.path
				? -1
				: 1,
	)
	const ranges: ReadRange[] = []
	for (const page of sortedRanges) {
		// Merge adjacent lines without copying earlier checkpoints into the active page.
		const lastRange = ranges.at(-1)
		if (lastRange && lastRange.path === page.path && page.start <= lastRange.end + 1) {
			lastRange.end = Math.max(page.end, lastRange.end)
		} else {
			ranges.push({ ...page })
		}
	}
	// Preserve an independent range list for every checkpoint.
	return ranges
}

/** Coalesce overlapping or touching ranges across pages, subjects, retries and resumed checkpoints. */
function addReadRange(readRanges: ReadRange[], readRange: ReadRange): void {
	for (let i = readRanges.length - 1; i >= 0; i--) {
		const priorRange = readRanges[i]
		// Leave unrelated files and disjoint ranges intact.
		if (
			!priorRange ||
			priorRange.path !== readRange.path ||
			priorRange.end + 1 < readRange.start ||
			readRange.end + 1 < priorRange.start
		) {
			continue
		}
		// Fold the old interval into this page and leave unrelated source alone.
		readRange.start = Math.min(priorRange.start, readRange.start)
		readRange.end = Math.max(priorRange.end, readRange.end)
		readRanges.splice(i, 1)
	}
	readRanges.push(readRange)
}

/** Reconstruct only evidence a cursor without page measurements can substantiate. */
export function countPartialReadLines(
	{ inspectionKind, findingBudgetCents }: { inspectionKind: InspectionKind; findingBudgetCents: number | null },
	findingPass?: InspectionSubjectPass,
	snapshotFiles?: ReadonlyMap<string, string>,
): number | undefined {
	if (inspectionKind === "upgrades" || (findingBudgetCents == null && !findingPass?.readRanges)) {
		return
	}
	if (findingPass?.readRanges?.length) {
		return countReadLines(findingPass.readRanges, inspectionKind)
	}
	// Count covered files once. Findings outside them prove only their cited lines.
	const readRanges: ReadRange[] = []
	for (const filePath of new Set(findingPass?.coveredPaths)) {
		const fileText = snapshotFiles?.get(filePath)
		if (fileText !== undefined) {
			readRanges.push({ path: filePath, start: 1, end: toFileLines(fileText).length })
		}
	}
	// Merge overlapping citations from the same file.
	for (const inspectionFinding of findingPass?.findings ?? []) {
		addReadRange(readRanges, {
			path: inspectionFinding.filePath,
			start: inspectionFinding.startLine,
			end: inspectionFinding.endLine,
		})
	}
	return countReadLines(readRanges, inspectionKind)
}

export function countReadLines(
	readRanges: InspectionSubjectPass["readRanges"],
	inspectionKind?: InspectionKind,
): number | undefined {
	return readRanges?.reduce((lineCount, readRange) => {
		if (inspectionKind === "quality" && (isRulebookPath(readRange.path) || isGuideCandidate(readRange.path))) {
			return lineCount
		}
		return lineCount + readRange.end - readRange.start + 1
	}, 0)
}

// Keep the original line coordinates without crediting the blank padding outside a declaration.
function addExcerptRange(readRanges: ReadRange[], readRange: ReadRange, fileExcerpt: string): void {
	const excerptLines = fileExcerpt.split("\n")
	let firstVisibleLine = 0
	// Close each visible interval at the first hidden line.
	for (let lineNumber = readRange.start; lineNumber <= readRange.end; lineNumber++) {
		if (excerptLines[lineNumber - 1]) {
			firstVisibleLine ||= lineNumber
		} else if (firstVisibleLine) {
			addReadRange(readRanges, { path: readRange.path, start: firstVisibleLine, end: lineNumber - 1 })
			firstVisibleLine = 0
		}
	}
	// Keep an interval that reaches the end of the returned page.
	if (firstVisibleLine) {
		addReadRange(readRanges, { path: readRange.path, start: firstVisibleLine, end: readRange.end })
	}
}

type SubjectTurn = {
	pass: InspectionSubjectPass
	subjects: readonly InspectionSubject[]
	previous: InspectionFindingUsage
	dollars: number
	pages: ReadRange[]
	excerpts?: ReadonlyMap<string, string>
	accepted: InspectionSubject[]
}

function recordReadRanges(
	readRanges: ReadRange[],
	readPages: ReadRange[],
	fileExcerpts?: ReadonlyMap<string, string>,
): void {
	// Count only delivered lines within a quoted excerpt.
	for (const readRange of readPages) {
		const fileExcerpt = fileExcerpts?.get(readRange.path)
		// Exclude padding only on partial declarations.
		if (fileExcerpt !== undefined) {
			addExcerptRange(readRanges, readRange, fileExcerpt)
		} else {
			addReadRange(readRanges, readRange)
		}
	}
}

/** Split combined integer totals in roster order. Attribute each accepted fingerprint to its verified subject. */
export function recordSubjectTurn({
	pass: findingPass,
	subjects: turnSubjects,
	previous: previousUsage,
	dollars: turnDollars,
	pages: readPages,
	accepted: acceptedSubjects,
	excerpts: fileExcerpts,
}: SubjectTurn): void {
	if (!findingPass.usage.bySubject || !findingPass.subjectReads || !findingPass.readRanges) {
		return
	}
	recordReadRanges(findingPass.readRanges, readPages, fileExcerpts)
	// Allocate each receipt across its active subjects.
	for (const [subjectIndex, inspectionSubject] of turnSubjects.entries()) {
		const subjectUsage: InspectionSubjectUsage | undefined = findingPass.usage.bySubject[inspectionSubject]
		if (!subjectUsage) {
			continue
		}
		// Rotate indivisible units by committed turn and record participation separately.
		const shareIndex =
			(subjectIndex + turnSubjects.length - (previousUsage.turnCount % turnSubjects.length)) % turnSubjects.length
		if (turnSubjects.length > 1) {
			subjectUsage.sharedTurns = (subjectUsage.sharedTurns ?? 0) + findingPass.usage.turnCount - previousUsage.turnCount
		}
		// Distribute cost and token totals once across participating subjects.
		const toSubjectUsageShare = (counterValue: number): number =>
			Math.floor(counterValue / turnSubjects.length) + Number(shareIndex < counterValue % turnSubjects.length)
		for (const counterName of usageCounters) {
			subjectUsage[counterName] += toSubjectUsageShare(findingPass.usage[counterName] - previousUsage[counterName])
		}
		// Allocate dollar fractions at receipt precision.
		subjectUsage.dollars =
			(Math.round(subjectUsage.dollars * 1e9) + toSubjectUsageShare(Math.round(turnDollars * 1e9))) / 1e9
		subjectUsage.findings += acceptedSubjects.filter((subjectName) => subjectName === inspectionSubject).length
		recordSubjectFiles(findingPass.subjectReads, inspectionSubject, subjectUsage, readPages)
	}
}

function recordSubjectFiles(
	subjectReads: Record<string, string[]>,
	inspectionSubject: InspectionSubject,
	subjectUsage: InspectionSubjectUsage,
	readPages: ReadRange[],
): void {
	if (!readPages.length) {
		return
	}
	// Count a path once for this session, even across a partition reset.
	const readPaths = new Set(subjectReads[inspectionSubject])
	for (const readPage of readPages) {
		readPaths.add(readPage.path)
	}
	// Save the distinct set and publish its count and state.
	subjectReads[inspectionSubject] = [...readPaths]
	subjectUsage.filesRead = readPaths.size
	subjectUsage.coverage = readPaths.size >= subjectUsage.scopeFiles ? "read" : "incomplete"
}
