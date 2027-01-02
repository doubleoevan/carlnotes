import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { reportWarning } from "@carlnotes/server/monitoring"
import { and, eq, sql } from "drizzle-orm"
import { toEarlierModelByPath, toPathsByEarlierModel, toStoredLeadDecisions } from "./earlierModelReads"
import type { InspectionFindingsResult } from "./findInspectionFindings"
import type { InspectionCheckpointStore } from "./inspectionCheckpoint"
import { type InspectionModuleNote, toInspectionModuleNotes } from "./inspectionModuleNotes"
import type { decideInspectionRead } from "./inspectionReadDecision"
import {
	compareInspectionMaps,
	INSPECTION_MAP_VERSION,
	type InspectionFileChanges,
	type StoredInspectionMap,
	type StoredInspectionMapFile,
	toStoredInspectionMap,
} from "./inspectionRepositoryMap"
import { INSPECTION_SCANNER_VERSIONS, INSPECTION_SCOPE_VERSION, inspectionPolicyKey } from "./inspectionScopes"
import type { InspectionSourceRead } from "./inspectionSourceRead"
import type { PinnedInspectionRow } from "./inspectionStages"
import { needsSyntaxBaseline, toParsedSyntaxLanguages } from "./inspectionSyntaxLanguages"
import { packLeadDecisions, unpackLeadDecisions } from "./leadDecisionFiles"
import { hasOnlyFollowUpGaps } from "./missedInspectionChecks"
import type { InspectionArchitecture } from "./readInspectionArchitecture"

export type InspectionReadEvidence = {
	skillAnswers?: import("./inspectionSkillAnswers").SkillAnswers
	fileNoteVersion?: number
	leadDecisions?: import("./inspectionLeads").LeadDecisions
	// the files that an earlier model read last, by that model's alias. this evidence's own model read every other file
	pathsByEarlierModel?: Record<string, string[]>
	// the languages that the read's reader parsed as syntax, including a language with no file in the snapshot.
	// evidence stored before the list has none
	syntaxLanguages?: string[]
	// the Python marker of evidence stored before the list. a read never writes the marker
	hasPythonSyntax?: boolean
	scopeVersion?: number
	policyKey?: string
	scannerVersions?: Record<string, number>
	commitSha: string
	map: StoredInspectionMap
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

// the read of the pinned source and what the Inspection does with the read
export type InspectionReadPlan = InspectionSourceRead & {
	canUseFileNotes?: boolean
	rules?: string
	rejectedPaths?: ReadonlySet<string>
	inspectionPayer: "platform" | "customer"
	decision: ReturnType<typeof decideInspectionRead>
	prior?: InspectionPriorRead
	// whether the Topic's last read is stored on a map of an earlier version, fails to decode or to pass the map check,
	// or lacks the syntax language of a selected file
	isBaselineUnusable?: boolean
	aiModelAlias: string
	selection: string
	commitCount: number | null
}
export const INSPECTION_READ_RULES = "snapshot-v1/notes-v1"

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

// Restrict both baseline and partial writes to the same running commit.
function runningInspection(pinnedInspection: PinnedInspectionRow): ReturnType<typeof and> {
	return and(
		eq(inspections.id, pinnedInspection.inspectionId),
		eq(inspections.topicId, pinnedInspection.topicId),
		eq(inspections.status, "running"),
		eq(inspections.commitSha, pinnedInspection.commitSha),
	)
}

/**
 * Marks the read partial. Drops its evidence unless the given gaps are all missed follow-up checks.
 */
export async function markPartialRead(
	pinnedInspection: PinnedInspectionRow,
	missedCheckGaps: InspectionGap[] = [],
): Promise<void> {
	const readReasons = [...new Set([...(pinnedInspection.readReasons ?? []), "incomplete"])]
	const evidenceFields = hasOnlyFollowUpGaps(missedCheckGaps) ? {} : { readEvidence: null }
	await db
		.update(inspections)
		.set({ readReasons, ...evidenceFields })
		.where(runningInspection(pinnedInspection))
}

/**
 * Compares an incremental read with the Topic's last read. A missing, superseded or unreadable last read compares
 * nothing, so every issue then needs a new check.
 */
export async function loadInspectionFileChanges(
	pinnedInspection: PinnedInspectionRow,
): Promise<InspectionFileChanges | undefined> {
	if (pinnedInspection.readMode !== "incremental") {
		return
	}

	// Read both pinned snapshots for comparison, as stored, so a value that fails to decode never fails the recheck
	const [historyRow] = await db
		.select({
			readEvidence: sql<unknown>`${inspections.readEvidence}`,
			readBaseline: sql<unknown>`${inspectionRepositories.readBaseline}`,
			inspectedCommitSha: inspectionRepositories.inspectedCommitSha,
		})
		.from(inspections)
		.innerJoin(inspectionRepositories, eq(inspectionRepositories.topicId, inspections.topicId))
		.where(and(eq(inspections.id, pinnedInspection.inspectionId), eq(inspections.topicId, pinnedInspection.topicId)))

	// Verify that the baseline belongs to the same selection. Another model's baseline proves unchanged files too.
	const previousEvidence = decodeReadEvidence(historyRow?.readBaseline, pinnedInspection.topicId).evidence
	const currentEvidence = decodeReadEvidence(historyRow?.readEvidence, pinnedInspection.topicId).evidence
	if (
		!previousEvidence ||
		!currentEvidence ||
		needsSyntaxBaseline(
			previousEvidence,
			currentEvidence.map.files.map((file) => file.path),
		) ||
		previousEvidence.commitSha !== historyRow?.inspectedCommitSha ||
		currentEvidence.commitSha !== pinnedInspection.commitSha ||
		// Check module and rule compatibility.
		previousEvidence.selection !== currentEvidence.selection ||
		previousEvidence.rules !== currentEvidence.rules
	) {
		return
	}
	return compareInspectionMaps(previousEvidence.map, currentEvidence.map)
}

// a stored read evidence value once decoded, with its state: usable, missing, outdated or unreadable. an outdated value
// has a map of an earlier version. an unreadable one fails to decode or its map fails the check
export type DecodedReadEvidence =
	| { state: "usable"; evidence: InspectionReadEvidence }
	| { state: "missing" | "outdated" | "unreadable"; evidence?: undefined }

/**
 * Decodes a stored read evidence value as its column does and checks its map's file list. A value that fails to decode
 * or to pass the check is unreadable and reports a warning with the Topic id and the step that failed, never a path.
 */
export function decodeReadEvidence(storedReadEvidence: unknown, topicId: string): DecodedReadEvidence {
	if (storedReadEvidence == null) {
		return { state: "missing" }
	}
	// decrypt, unzip and parse the stored value, and restore the files of its lead decisions. both read evidence columns
	// have one codec
	let readEvidence: {
		map?: { version?: unknown; files?: unknown }
		leadDecisions?: InspectionReadEvidence["leadDecisions"]
	} | null
	try {
		const packedReadEvidence = inspections.readEvidence.mapFromDriverValue(storedReadEvidence) as typeof readEvidence
		readEvidence = packedReadEvidence && unpackLeadDecisions(packedReadEvidence)
	} catch {
		reportWarning("Inspection read evidence unreadable", { topicId, failedStep: "decode" })
		return { state: "unreadable" }
	}

	// treat a map with no version or of a later version as no baseline. a map of an earlier version lists other edges
	const mapVersion = readEvidence?.map?.version
	if (typeof mapVersion !== "number" || mapVersion > INSPECTION_MAP_VERSION) {
		return { state: "missing" }
	}
	if (mapVersion < INSPECTION_MAP_VERSION) {
		return { state: "outdated" }
	}
	// check each file's entries that a read compares
	const mapFiles = readEvidence?.map?.files
	if (!Array.isArray(mapFiles) || !mapFiles.every(isStoredMapFile)) {
		reportWarning("Inspection read evidence unreadable", { topicId, failedStep: "check" })
		return { state: "unreadable" }
	}
	return { state: "usable", evidence: readEvidence as InspectionReadEvidence }
}

// a stored map file with its path, hash, size, imports, importers, unresolved imports, symbols and queries, and its
// calls if it has any
function isStoredMapFile(mapFile: unknown): boolean {
	const storedFile = mapFile as Partial<Record<keyof StoredInspectionMapFile, unknown>> | null
	// require each field that a read compares, and the calls only if the file has any
	return (
		typeof storedFile?.path === "string" &&
		typeof storedFile.hash === "string" &&
		typeof storedFile.bytes === "number" &&
		[storedFile.references, storedFile.callers, storedFile.unresolved, storedFile.symbols, storedFile.queries].every(
			Array.isArray,
		) &&
		(storedFile.calls === undefined || Array.isArray(storedFile.calls))
	)
}

/**
 * Stages complete evidence only, under the policy key that the pass started with.
 */
export async function stageInspectionEvidence(
	pinnedInspection: PinnedInspectionRow,
	readPlan: InspectionReadPlan,
	{
		architecture,
		usage,
		leadDecisions,
		skillReview,
	}: Pick<InspectionFindingsResult, "architecture" | "leadDecisions" | "skillReview"> & {
		usage?: { policyKey?: string }
	},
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
	// an incremental read adds to the last read. a full read replaces the last read
	const extendedBaseline = readDecision.mode === "incremental" ? priorEvidence : undefined
	const lastFullAt = extendedBaseline?.lastFullAt ?? pinnedInspection.startedAt.toISOString()
	const earlierModelByPath = toEarlierModelByPath({
		priorRead: extendedBaseline,
		aiModelAlias,
		filePaths: repositoryMap.files.map((mapFile) => mapFile.path),
		selectedPaths: readDecision.paths,
	})
	// Preserve the capability of the policy that actually read the files.
	const policyKey = usage?.policyKey ?? inspectionPolicyKey(pinnedInspection.inspectionKind)
	const evidence: InspectionReadEvidence = {
		skillAnswers: skillReview?.answers,
		// a read without file notes keeps the last read's note version, so a later read can use the last read's notes again
		fileNoteVersion: leadDecisions || (usage && "writtenNotes" in usage) ? 1 : extendedBaseline?.fileNoteVersion,
		leadDecisions: toStoredLeadDecisions({
			leadDecisions,
			map: repositoryMap,
			priorRead: extendedBaseline,
			earlierModelByPath,
		}),
		pathsByEarlierModel: toPathsByEarlierModel(earlierModelByPath),
		syntaxLanguages: toParsedSyntaxLanguages(policyKey),
		commitSha: pinnedInspection.commitSha,
		scopeVersion: INSPECTION_SCOPE_VERSION,
		policyKey,
		scannerVersions: INSPECTION_SCANNER_VERSIONS,
		selection,
		map: toStoredInspectionMap(repositoryMap),
		alias: aiModelAlias,
		rules: readRulesIdentity,
		lastFullAt,
		architecture,
		notes: toInspectionModuleNotes(readPlan, architecture),
		commitCount,
	}
	await db
		.update(inspections)
		.set({
			readMode: readDecision.mode,
			baseCommitSha: extendedBaseline?.commitSha ?? null,
			readAlias: aiModelAlias,
			readReasons: readDecision.reasons,
			readEvidence: packLeadDecisions(evidence),
			skillsUsed: skillReview?.used,
		})
		.where(runningInspection(pinnedInspection))
}
