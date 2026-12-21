import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { fenceRepositoryText } from "@carlnotes/models/prompts/write"
import { reportErrorName } from "@carlnotes/server/monitoring"
import { collectInspectionFindingCandidates } from "./inspectionCandidates"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinder"
import { buildInspectionFindingPassPrompts, toFindingPass } from "./inspectionFindingPrompts"
import { limitInspectionMap } from "./inspectionRepositoryMap"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import {
	type InspectionSessionEvidence,
	limitSessionMapIfEnabled,
	resolveInspectionModelFiles,
} from "./inspectionSubjectSessions"

/**
 * Checks whether this scoped read can run concurrent subject sessions.
 */
export function canPoolInspectionSubjects(
	options: InspectionFinderOptions,
	pass: InspectionFindingPassCheckpoint,
	subjects: readonly InspectionSubject[],
	isCombinedSubjectRead: boolean,
): boolean {
	return (
		!!options.scopedReads &&
		!!options.readMode &&
		!options.pooledSubject &&
		!isCombinedSubjectRead &&
		subjects.length > 1 &&
		// Keep a resumed pass on its original scheduling policy.
		!!pass.usage.bySubject &&
		(!!pass.sessions || (!pass.step && !pass.resumedSubjects))
	)
}

/**
 * Builds the shared directory and architecture context for subject sessions.
 */
export async function buildSharedInspectionPromptPrefix(
	options: InspectionFinderOptions,
): Promise<InspectionSessionEvidence["prompts"]["system"]> {
	const maskedFiles = resolveInspectionModelFiles(options)
	const map = limitInspectionMap(options.sourceRead.map, maskedFiles)
	const prompts = await buildInspectionFindingPassPrompts({
		...options,
		snapshotFiles: new Map(),
		map: map.files.length >= 50 ? map : undefined,
		fieldNotes: [],
		context: { pages: [], releases: [], costDollars: 0 },
	})
	// Fence the validated architecture with the same nonce as the directory.
	const block = prompts.system.at(-1)
	if (block && options.sharedArchitecture) {
		block.text += `\n${fenceRepositoryText(JSON.stringify(options.sharedArchitecture), options.pass.nonce)}`
	}
	return prompts.system
}

/**
 * Runs the source checks once for the selected subjects.
 */
export async function prepareInspectionFindingCandidates(
	options: InspectionFinderOptions,
	pass: InspectionFindingPassCheckpoint,
): Promise<Awaited<ReturnType<typeof collectInspectionFindingCandidates>> | undefined> {
	if (options.pooledSubject) {
		return options.pooledSubject.inspectionFindingCandidatesBySubject
	}
	// skip the checks of a read without a map as if they failed. no check can read a missing call as evidence
	if (options.sourceRead.readerFailure) {
		pass.isStaticAnalysisIncomplete = true
		return undefined
	}
	// Degrade a failed scanner independently of the model read.
	try {
		return await collectInspectionFindingCandidates({ ...options, findingPass: toFindingPass(options.inspectionKind) })
	} catch (error) {
		options.signal?.throwIfAborted()
		// Retain the original scopes and label incomplete checks.
		reportErrorName(error, "inspection", { read: "staticChecks" })
		pass.isStaticAnalysisIncomplete = true
		return undefined
	}
}

/**
 * Limits the repository map to the current session.
 */
export function toInspectionFinderMap(options: InspectionFinderOptions): InspectionSourceRead["map"] | undefined {
	return options.pass.subjectIndex === undefined
		? undefined
		: limitInspectionMap(options.sourceRead.map, options.snapshotFiles)
}

/**
 * Builds prompts for reads that started without subject sessions.
 */
export async function buildUnscopedInspectionPrompts(
	options: InspectionFinderOptions,
	hasScopedReads: boolean,
	snapshotFiles: Map<string, string>,
	map: InspectionSourceRead["map"] | undefined,
): Promise<InspectionSessionEvidence["prompts"] | undefined> {
	return hasScopedReads
		? undefined
		: buildInspectionFindingPassPrompts({
				...options,
				snapshotFiles: snapshotFiles,
				map: limitSessionMapIfEnabled(map, snapshotFiles),
			})
}
