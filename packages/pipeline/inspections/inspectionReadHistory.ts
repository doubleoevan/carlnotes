import type { InspectionGap } from "@carlnotes/contracts/inspections"
import { SYNTAX_LANGUAGES } from "@carlnotes/contracts/sourceReader"
import { db } from "@carlnotes/db"
import { inspectionRepositories, inspections } from "@carlnotes/db/schema/inspections"
import { reportWarning } from "@carlnotes/server/monitoring"
import { and, eq, sql } from "drizzle-orm"
import type { InspectionFindingsResult } from "./findInspectionFindings"
import type { InspectionCheckpointStore } from "./inspectionCheckpoint"
import { PHP_PATH_PATTERN } from "./inspectionFileRules"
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
import { packLeadDecisions, unpackLeadDecisions } from "./leadDecisionFiles"
import { hasOnlyFollowUpGaps } from "./missedInspectionChecks"
import type { InspectionArchitecture } from "./readInspectionArchitecture"
import { RUBY_PATH_PATTERN } from "./rubyFilePaths"

export type InspectionReadEvidence = {
	skillAnswers?: import("./inspectionSkillAnswers").SkillAnswers
	fileNoteVersion?: number
	leadDecisions?: import("./inspectionLeads").LeadDecisions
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

// the path pattern of each language that gained syntax support after map version 2
const LATER_SYNTAX_LANGUAGE_PATH_PATTERNS: Record<string, RegExp> = {
	python: /\.py$/i,
	rust: /\.rs$/i,
	java: /\.java$/i,
	kotlin: /\.kts?$/i,
	php: PHP_PATH_PATTERN,
	csharp: /\.cs$/i,
	vue: /\.vue$/i,
	svelte: /\.svelte$/i,
	ruby: RUBY_PATH_PATTERN,
	swift: /\.swift$/i,
}

// the base list of languages, which every reader of map version 2 parsed as syntax
const BASE_SYNTAX_LANGUAGES = SYNTAX_LANGUAGES.filter(
	(syntaxLanguage) => !Object.hasOwn(LATER_SYNTAX_LANGUAGE_PATH_PATTERNS, syntaxLanguage),
)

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

/**
 * Checks whether any path matches the pattern of a language that the evidence's syntax languages lack.
 */
export function needsSyntaxBaseline(readEvidence: InspectionReadEvidence, filePaths: Iterable<string>): boolean {
	// keep the path pattern of each language that the evidence's list lacks
	const syntaxLanguages = toSyntaxLanguages(readEvidence)
	const missingSyntaxLanguagePathPatterns = Object.entries(LATER_SYNTAX_LANGUAGE_PATH_PATTERNS)
		.filter(([syntaxLanguage]) => !syntaxLanguages.includes(syntaxLanguage))
		.map(([, pathPattern]) => pathPattern)

	// match each path by its extension, so an empty file and a file that the parser left out count too
	for (const filePath of filePaths) {
		if (missingSyntaxLanguagePathPatterns.some((pathPattern) => pathPattern.test(filePath))) {
			return true
		}
	}
	return false
}

// the languages that the evidence's reader parsed as syntax. evidence stored before the list has the base list, and
// Python too if it has the Python marker
function toSyntaxLanguages({ syntaxLanguages, hasPythonSyntax }: InspectionReadEvidence): readonly string[] {
	return syntaxLanguages ?? (hasPythonSyntax ? [...BASE_SYNTAX_LANGUAGES, "python"] : BASE_SYNTAX_LANGUAGES)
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

	// Verify that the baseline belongs to the same selection and model.
	const previousEvidence = decodeReadEvidence(
		historyRow?.readBaseline,
		pinnedInspection.topicId,
		pinnedInspection.inspectionId,
	).evidence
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
		// Check module, rule and model compatibility.
		previousEvidence.selection !== currentEvidence.selection ||
		previousEvidence.rules !== currentEvidence.rules ||
		previousEvidence.alias !== currentEvidence.alias
	) {
		return
	}
	return compareInspectionMaps(previousEvidence.map, currentEvidence.map)
}

// a stored read evidence value once decoded, with its state: usable, missing, outdated or unreadable. an outdated value
// has a map of an earlier version. an unreadable one fails to decode or its map fails the check
export type DecodedReadEvidence =
	| { state: "usable"; evidence: InspectionReadEvidence }
	| { state: "missing" | "outdated" | "unreadable" | "modelChanged"; evidence?: undefined }

/**
 * Decodes a stored read evidence value as its column does and checks its map's file list. A value that fails to decode
 * or to pass the check is unreadable and reports a warning with the Topic id and the step that failed, never a path.
 */
export function decodeReadEvidence(
	storedReadEvidence: unknown,
	topicId: string,
	inspectionId?: string,
): DecodedReadEvidence {
	if (storedReadEvidence == null) {
		return { state: "missing" }
	}
	// decrypt, unzip and parse the stored value, and restore the files of its lead decisions. both read evidence columns
	// have one codec
	let readEvidence: {
		activeInspectionId?: string
		modelChanged?: boolean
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

	// Distinguish the owner's model change from missing evidence.
	if (readEvidence?.modelChanged === true && (!inspectionId || inspectionId !== readEvidence.activeInspectionId)) {
		return { state: "modelChanged" }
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
	const lastFullAt =
		readDecision.mode === "incremental" && priorEvidence
			? priorEvidence.lastFullAt
			: pinnedInspection.startedAt.toISOString()
	// Preserve the capability of the policy that actually read the files.
	const currentPolicy = inspectionPolicyKey(pinnedInspection.inspectionKind)
	const policyKey = usage?.policyKey ?? currentPolicy
	const evidence: InspectionReadEvidence = {
		skillAnswers: skillReview?.answers,
		fileNoteVersion: leadDecisions || (usage && "writtenNotes" in usage) ? 1 : undefined,
		leadDecisions,
		syntaxLanguages: policyKey === currentPolicy ? [...SYNTAX_LANGUAGES] : BASE_SYNTAX_LANGUAGES,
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
			readEvidence: packLeadDecisions(evidence),
			skillsUsed: skillReview?.used,
		})
		.where(runningInspection(pinnedInspection))
}
