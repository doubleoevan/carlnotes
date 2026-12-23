// Performance, Code Quality and Security share a checkpointed pass over the selected snapshot.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspections"
import type { toToolResultFence } from "@carlnotes/models/prompts/write"
import { z } from "zod"
import type { collectInspectionFindingCandidates } from "./inspectionCandidates"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinder"
import type { buildInspectionFindingPassPrompts } from "./inspectionFindingPrompts"
import { type InspectionRepositoryMap, limitInspectionMap, readModuleIndex } from "./inspectionRepositoryMap"
import { toInspectionScopePaths } from "./inspectionSubjectContinuation"
import { initializeSubjectUsage } from "./inspectionSubjectUsage"
import { redactInspectionModelFiles } from "./redactInspectionModelFiles"
import { type InspectionTool, toInspectionTool } from "./snapshotReadTools"

// Limit shared sessions to small incremental reads.
const MAX_COMBINED_SUBJECT_READ_BYTES = 64 * 1024

/**
 * Exposes only the declarations visible to the current subject.
 */
export function addInspectionMapTool(
	tools: InspectionTool[],
	repositoryMap: InspectionRepositoryMap | undefined,
): void {
	// Bind the map tool to the current subject.
	if (repositoryMap) {
		tools.push(
			toInspectionTool({
				name: "readMap",
				description:
					"Look up declarations and dependencies by exact file or directory prefix. Use ./ for top-level files. Continue with next within the same prefix.",
				inputSchema: z.strictObject({
					prefix: z.string().min(1).max(4096),
					start: z.number().int().nonnegative().optional(),
				}),
				run: ({ prefix, start: startIndex = 0 }) => ({
					text: readModuleIndex(repositoryMap, prefix, startIndex),
					isError: false,
				}),
			}),
		)
	}
}

/**
 * Preserves the kind’s subject order when resuming unfinished work.
 */
export function remainingInspectionSubjects(
	inspectionKind: InspectionKind,
	unfinishedSubjects: string[] | undefined,
): (typeof INSPECTION_KINDS)[InspectionKind]["subjects"] {
	const inspectionSubjects = INSPECTION_KINDS[inspectionKind].subjects
	return unfinishedSubjects
		? inspectionSubjects.filter((subjectName) => unfinishedSubjects.includes(subjectName))
		: inspectionSubjects
}

export type InspectionSessionEvidence = {
	prompts: Awaited<ReturnType<typeof buildInspectionFindingPassPrompts>>
	tools: InspectionTool[]
	fenceToolResult: ReturnType<typeof toToolResultFence>
}

type SessionPlanOptions = {
	roster: readonly InspectionSubject[]
	pass: InspectionFindingPassCheckpoint
	map?: InspectionRepositoryMap
	scoped: boolean
	snapshotFiles: Map<string, string>
	mode: InspectionFinderOptions["readMode"]
	// the candidates of each subject, or none if the preliminary checks failed
	inspectionFindingCandidatesBySubject: Awaited<ReturnType<typeof collectInspectionFindingCandidates>> | undefined
}

/**
 * Pins the paths, active subjects and shared session eligibility for this attempt.
 */
export function planInspectionSubjectSessions({
	roster: subjectRoster,
	pass: findingPass,
	map: repositoryMap,
	scoped: hasScopedReads,
	snapshotFiles,
	mode: readMode,
	inspectionFindingCandidatesBySubject,
}: SessionPlanOptions): {
	scopes: Map<InspectionSubject, string[]>
	inspectionSubjects: readonly InspectionSubject[]
	firstScope: string[]
	isCombinedSubjectRead: boolean
} {
	// Freeze the first attempt's permitted paths. A change in scanner availability cannot shift the cursor.
	const scopePathsBySubject = new Map<InspectionSubject, string[]>()
	for (const inspectionSubject of subjectRoster) {
		const savedScopePaths = findingPass.scopePathsBySubject?.[inspectionSubject]
		const orderedScopePaths =
			savedScopePaths?.filter((filePath) => snapshotFiles.has(filePath)) ??
			toInspectionScopePaths({
				snapshotFiles,
				repositoryMap,
				inspectionSubject: hasScopedReads ? inspectionSubject : undefined,
				candidates: inspectionFindingCandidatesBySubject
					? inspectionFindingCandidatesBySubject.get(inspectionSubject)
					: null,
			})
		scopePathsBySubject.set(inspectionSubject, orderedScopePaths)
	}
	// Pin the active roster before splitting the Budget.
	const inspectionSubjects = hasScopedReads
		? subjectRoster.filter((inspectionSubject) => scopePathsBySubject.get(inspectionSubject)?.length)
		: subjectRoster
	if (hasScopedReads) {
		findingPass.scopePathsBySubject = Object.fromEntries(scopePathsBySubject)
		findingPass.activeSubjects = [...inspectionSubjects]
		initializeSubjectUsage(findingPass, snapshotFiles, scopePathsBySubject, inspectionFindingCandidatesBySubject)
	}
	// Combine small incremental sessions only when their entire permission sets match.
	const firstSubjectPaths = scopePathsBySubject.get(inspectionSubjects[0] ?? "stackHealth") ?? []
	const hasIdenticalScopes =
		!hasScopedReads ||
		inspectionSubjects.every(
			(subjectName) =>
				subjectName !== "duplication" && Bun.deepEquals(scopePathsBySubject.get(subjectName), firstSubjectPaths),
		)
	const isCombinedSubjectRead =
		hasIdenticalScopes &&
		shouldCombineInspectionSubjects(readMode, repositoryMap) &&
		!findingPass.outageFailures &&
		!findingPass.resumedSubjects

	return { scopes: scopePathsBySubject, inspectionSubjects, firstScope: firstSubjectPaths, isCombinedSubjectRead }
}

/**
 * Reuses a masked selection when the caller already prepared one.
 */
export function resolveInspectionModelFiles(finderOptions: InspectionFinderOptions): Map<string, string> {
	return (
		finderOptions.modelFiles ?? redactInspectionModelFiles(finderOptions.inspectionKind, finderOptions.snapshotFiles)
	)
}

/**
 * Limits the enabled map to the files that the session may read.
 */
export function limitSessionMapIfEnabled(
	repositoryMap: InspectionRepositoryMap | undefined,
	sessionFiles: Map<string, string>,
): InspectionRepositoryMap | undefined {
	return repositoryMap ? limitInspectionMap(repositoryMap, sessionFiles) : undefined
}

// Small incremental reads share an evidence window across subjects. Full reads isolate each subject.
function shouldCombineInspectionSubjects(
	readMode: InspectionFinderOptions["readMode"],
	repositoryMap?: InspectionRepositoryMap,
): boolean {
	const repositoryBytes =
		repositoryMap?.files.reduce((byteSum, repositoryFile) => byteSum + repositoryFile.bytes, 0) ?? 0
	return readMode === "incremental" && !!repositoryMap && repositoryBytes <= MAX_COMBINED_SUBJECT_READ_BYTES
}
