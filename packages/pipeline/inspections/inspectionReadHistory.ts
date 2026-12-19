import { db } from "@carlnotes/db"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { and, eq, isNull, or } from "drizzle-orm"
import type { InspectionFindingsResult } from "./findInspectionFindings"
import type { InspectionCheckpointStore } from "./inspectionCheckpoint"
import type { decideInspectionRead } from "./inspectionReadDecision"
import {
	INSPECTION_MAP_VERSION,
	type InspectionRepositoryMap,
	toStoredInspectionMap,
	unchangedInspectionFiles,
} from "./inspectionRepositoryMap"
import { INSPECTION_SCANNER_VERSIONS, INSPECTION_SCOPE_VERSION, inspectionPolicyKey } from "./inspectionScopes"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { PinnedInspectionRow } from "./inspectionStages"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

export type InspectionReadEvidence = {
	scopeVersion?: number
	policyKey?: string
	scannerVersions?: Record<string, number>
	commitSha: string
	map: InspectionRepositoryMap
	selection: string
	rules: string
	alias: string
	lastFullAt: string
	architecture: InspectionArchitecture
	notes: InspectionModuleNote[]
	commitCount: number | null
}

// what a pass keeps of the last read. every field but the map stays, and each file's hash takes the map's place
export type InspectionPriorRead = Omit<InspectionReadEvidence, "map"> & { hashes: ReadonlyMap<string, string> }

type InspectionModuleNote = {
	path: string
	role: string
	digest: string
	callers: string[]
	outputs: string[]
	queries: number[]
	uncertain: string[]
	citations: number[]
}

// the read of the pinned source and what the Inspection does with the read
export type InspectionReadPlan = InspectionSourceRead & {
	rules?: string
	rejectedPaths?: ReadonlySet<string>
	inspectionPayer: "platform" | "customer"
	decision: ReturnType<typeof decideInspectionRead>
	prior?: InspectionPriorRead
	// whether the Topic's last read is stored on a map of an earlier version
	isBaselineOutdated?: boolean
	aiModelAlias: string
	selection: string
	commitCount: number | null
}
export const INSPECTION_READ_RULES = "snapshot-v1/notes-v1"

/**
 * Checks whether a deploy changed the map version under an incremental read, which leaves no baseline to continue from.
 */
export function isIncrementalReadInterrupted(
	pinnedInspection: Pick<PinnedInspectionRow, "readAlias" | "readMode">,
	readPlan: Pick<InspectionReadPlan, "isBaselineOutdated">,
): boolean {
	return Boolean(
		pinnedInspection.readAlias && pinnedInspection.readMode === "incremental" && readPlan.isBaselineOutdated,
	)
}

/**
 * Binds the model and the mode of a scheduled or creation read before its first charge and refuses a conflicting retry.
 */
export async function pinInspectionRead(
	pinnedInspection: PinnedInspectionRow,
	readPlan: Pick<InspectionReadPlan, "aiModelAlias" | "isBaselineOutdated"> & {
		decision: Pick<InspectionReadPlan["decision"], "mode">
	},
): Promise<void> {
	const { aiModelAlias, decision: readDecision } = readPlan
	if (pinnedInspection.readAlias) {
		// an interrupted incremental read keeps its confirmed mode and closes without another finding step
		const hasReadModeChanged =
			readDecision.mode !== pinnedInspection.readMode && !isIncrementalReadInterrupted(pinnedInspection, readPlan)
		if (aiModelAlias !== pinnedInspection.readAlias || hasReadModeChanged) {
			throw new Error("Inspection estimate changed")
		}
		return
	}
	// Leave older workflows on their original binding.
	if (pinnedInspection.findingBudgetCents == null) {
		return
	}
	// Only accept the first binding or an identical retry.
	const [updated] = await db
		.update(inspections)
		.set({ readAlias: aiModelAlias, readMode: readDecision.mode })
		.where(
			and(
				eq(inspections.id, pinnedInspection.inspectionId),
				eq(inspections.status, "running"),
				eq(inspections.commitSha, pinnedInspection.commitSha),
				or(
					isNull(inspections.readAlias),
					and(eq(inspections.readAlias, aiModelAlias), eq(inspections.readMode, readDecision.mode)),
				),
			),
		)
		.returning({ id: inspections.id })
	if (!updated) {
		throw new Error("Inspection estimate changed")
	}
}

/**
 * Computes changed areas from both pinned trees. Never counts the wider follow-up search as a change.
 */
export function inspectionUpdate(
	readPlan: InspectionReadPlan,
): { commitCount: number | null; areas: string[] } | undefined {
	if (readPlan.decision.mode !== "incremental" || !readPlan.prior) {
		return
	}

	// Group actual changes by their first two folders.
	const previousHashes = readPlan.prior.hashes
	const changedPaths = readPlan.map.files
		.filter((mapFile) => mapFile.hash !== previousHashes.get(mapFile.path))
		.map((mapFile) => mapFile.path)
	const changedAreas = new Set(
		[...changedPaths, ...readPlan.decision.removed].map((filePath) => filePath.split("/").slice(0, 2).join("/")),
	)
	return { commitCount: readPlan.commitCount, areas: [...changedAreas].sort().slice(0, 20) }
}

/**
 * Saves the update inside the encrypted checkpoint. The paths of the update stay outside workflow history.
 */
export async function saveInspectionUpdate(
	checkpointStore: InspectionCheckpointStore,
	update: ReturnType<typeof inspectionUpdate>,
): Promise<void> {
	if (!update) {
		return
	}

	// Add the update to the last committed checkpoint.
	const completedCheckpoint = await checkpointStore.read()
	if (!completedCheckpoint) {
		throw new Error("Missing inspection checkpoint")
	}
	await checkpointStore.write({ ...completedCheckpoint, inspectionUpdate: update }, 0)
}

// Keep unchanged citations and retire paths missing from the new pinned tree.
function moduleNotes(readPlan: InspectionReadPlan, architecture: InspectionArchitecture): InspectionModuleNote[] {
	const priorNotesByPath = new Map(readPlan.prior?.notes.map((moduleNote) => [moduleNote.path, moduleNote]))
	const affectedPaths = new Set(readPlan.decision.paths)
	return readPlan.map.files.map((mapFile) => {
		const savedNote = priorNotesByPath.get(mapFile.path)
		// Feedback invalidates the linked summary independently of the source digest. Rebuild from current references only.
		const shouldRebuildNote = readPlan.rejectedPaths?.has(mapFile.path)
		if (!shouldRebuildNote && savedNote?.digest === mapFile.hash && !affectedPaths.has(mapFile.path)) {
			return savedNote
		}
		const matchingComponent = architecture.components.find((architectureComponent) =>
			architectureComponent.filePaths.includes(mapFile.path),
		)
		const exportedSymbols = mapFile.symbols.filter((declaration) => declaration.exported)
		return {
			path: mapFile.path,
			digest: mapFile.hash,
			role: shouldRebuildNote ? "Review the current source" : (matchingComponent?.role ?? "Unclassified"),
			callers: mapFile.callers,
			queries: shouldRebuildNote ? [] : mapFile.queries,
			outputs: exportedSymbols.map((exportedSymbol) => exportedSymbol.name),
			uncertain: mapFile.unresolved,
			citations: [
				...new Set([
					1,
					...mapFile.routes,
					...mapFile.jobs,
					...mapFile.queries,
					...exportedSymbols.map((exportedSymbol) => exportedSymbol.line),
				]),
			],
		}
	})
}

/**
 * Marks the read partial. The mark keeps the last complete baseline if accuracy or recheck evidence ran out.
 */
export async function markPartialRead(pinnedInspection: PinnedInspectionRow): Promise<void> {
	const readReasons = [...new Set([...(pinnedInspection.readReasons ?? []), "incomplete"])]
	await db
		.update(inspections)
		.set({ readEvidence: null, readReasons })
		.where(
			and(
				eq(inspections.id, pinnedInspection.inspectionId),
				eq(inspections.topicId, pinnedInspection.topicId),
				eq(inspections.status, "running"),
				eq(inspections.commitSha, pinnedInspection.commitSha),
			),
		)
}

/**
 * Returns only the notes still backed by identical files. The Journal is revalidated separately on every use.
 */
export function priorInspectionNotes(readPlan: InspectionReadPlan): string[] {
	if (readPlan.decision.mode !== "incremental" || !readPlan.prior) {
		return []
	}
	// Keep prior notes near the selected files.
	const filesByPath = new Map(readPlan.map.files.map((mapFile) => [mapFile.path, mapFile]))
	const selectedPaths = new Set(readPlan.decision.paths)
	const adjacentPaths = new Set(
		readPlan.map.files
			.filter((mapFile) => selectedPaths.has(mapFile.path))
			.flatMap((mapFile) => [...mapFile.references, ...mapFile.callers]),
	)
	return readPlan.prior.notes
		.filter(
			(moduleNote) =>
				!readPlan.rejectedPaths?.has(moduleNote.path) &&
				filesByPath.get(moduleNote.path)?.hash === moduleNote.digest &&
				(selectedPaths.has(moduleNote.path) || adjacentPaths.has(moduleNote.path)),
		)
		.slice(0, 30)
		.map(({ path: filePath, role, outputs: exportedSymbols, queries, citations }) =>
			JSON.stringify({
				path: filePath,
				role: role.slice(0, 400),
				outputs: exportedSymbols.slice(0, 10),
				queries: queries.slice(0, 8),
				citations: citations.slice(0, 8),
			}),
		)
}

// Both maps come from this Topic. A missing or superseded baseline always takes the model recheck.
export async function unchangedInspectionEvidence(
	pinnedInspection: PinnedInspectionRow,
): Promise<Set<string> | undefined> {
	if (pinnedInspection.readMode !== "incremental") {
		return
	}

	// Read both pinned snapshots for comparison.
	const [historyRow] = await db
		.select({
			current: inspections.readEvidence,
			previous: inspectionRepositories.readBaseline,
			last: inspectionRepositories.inspectedCommitSha,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(and(eq(inspections.id, pinnedInspection.inspectionId), eq(inspections.topicId, pinnedInspection.topicId)))

	// Verify that the baseline belongs to the same selection and model.
	const previousEvidence = historyRow?.previous as InspectionReadEvidence | null
	const currentEvidence = historyRow?.current as InspectionReadEvidence | null
	if (
		!previousEvidence ||
		!currentEvidence ||
		previousEvidence.commitSha !== historyRow?.last ||
		currentEvidence.commitSha !== pinnedInspection.commitSha ||
		// a map of an earlier version lists other edges. unchanged files of an earlier map prove nothing
		previousEvidence.map.version !== INSPECTION_MAP_VERSION ||
		currentEvidence.map.version !== INSPECTION_MAP_VERSION ||
		// Check module, rule and model compatibility.
		previousEvidence.selection !== currentEvidence.selection ||
		previousEvidence.rules !== currentEvidence.rules ||
		previousEvidence.alias !== currentEvidence.alias
	) {
		return
	}
	return unchangedInspectionFiles(previousEvidence.map, currentEvidence.map)
}

/**
 * Stages complete evidence only, under the policy key that the pass started with.
 */
export async function stageInspectionEvidence(
	pinnedInspection: PinnedInspectionRow,
	readPlan: InspectionReadPlan,
	{ architecture, usage }: Pick<InspectionFindingsResult, "architecture"> & { usage?: { policyKey?: string } },
): Promise<void> {
	const {
		map: repositoryMap,
		selection,
		aiModelAlias,
		prior: priorEvidence,
		decision: readDecision,
		commitCount,
		rules: readRulesIdentity = INSPECTION_READ_RULES,
	} = readPlan
	const lastFullAt =
		readDecision.mode === "incremental" && priorEvidence
			? priorEvidence.lastFullAt
			: pinnedInspection.startedAt.toISOString()
	const evidence: InspectionReadEvidence = {
		commitSha: pinnedInspection.commitSha,
		scopeVersion: INSPECTION_SCOPE_VERSION,
		policyKey: usage?.policyKey ?? inspectionPolicyKey(pinnedInspection.inspectionKind),
		scannerVersions: INSPECTION_SCANNER_VERSIONS,
		selection,
		map: toStoredInspectionMap(repositoryMap),
		alias: aiModelAlias,
		rules: readRulesIdentity,
		lastFullAt,
		architecture,
		notes: moduleNotes(readPlan, architecture),
		commitCount,
	}
	await db
		.update(inspections)
		.set({
			readMode: readDecision.mode,
			baseCommitSha: readDecision.mode === "incremental" ? priorEvidence?.commitSha : null,
			readAlias: aiModelAlias,
			readReasons: readDecision.reasons,
			readEvidence: evidence,
		})
		.where(
			and(
				eq(inspections.id, pinnedInspection.inspectionId),
				eq(inspections.topicId, pinnedInspection.topicId),
				eq(inspections.status, "running"),
				eq(inspections.commitSha, pinnedInspection.commitSha),
			),
		)
}
