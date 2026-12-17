// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	type InspectionFindingSeverity,
	type InspectionFindingStatus,
	inspectionFindingSeverities,
	MODULE_SYMBOL_NAME,
} from "@carlnotes/contracts/inspectionFindings"
import { isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import { INSPECTION_KIND_NAMES, type InspectionFindingType } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPerformanceControlsBlock, loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { and, eq, inArray } from "drizzle-orm"
import { z } from "zod"
import type {
	InspectionCheckpoint,
	InspectionCheckpointStore,
	InspectionRecheckResult,
	InspectionRechecks,
} from "./inspectionCheckpoint"
import { toArchitectureAndRecheckLimitCents } from "./inspectionCost"
import {
	holdsSymbolName,
	matchStoredInspectionFindings,
	readSymbolLines,
	type SymbolLines,
} from "./inspectionFindingFingerprint"
import { currentGuidanceEvidence, readSnapshotMapFiles } from "./inspectionGuidance"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { limitedSeverity, type VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the stored statuses a recheck can change. a fixed or dismissed finding that is not reported stays as it is
const RECHECKED_STATUSES = new Set<InspectionFindingStatus>(["fixedUnverified", "open", "reopened"])

// the most changed neighbor files a Security recheck reads, and the most lines of each
const MAX_RECHECK_NEIGHBOR_FILES = 4
const MAX_RECHECK_NEIGHBOR_LINES = 200

// a recheck's output
const recheckOutput = z.strictObject({
	mechanismStatus: z.enum(["present", "absent", "uncertain"]),
	severity: z.enum(inspectionFindingSeverities),
	isOnHotPath: z.boolean(),
})

// a stored finding as the recheck reads it
export type RecheckableInspectionFinding = {
	id: string
	fixGuidance?: string | null
	evidenceDigest?: string | null
	fingerprint: string
	status: InspectionFindingStatus
	// where the finding is, what it is, the mechanism the recheck looks for, and the severity and hot path flag it checks
	filePath: string
	symbolName: string
	findingType: InspectionFindingType
	qualityEvidence?: VerifiedInspectionFinding["qualityEvidence"]
	startLine: number
	endLine: number
	mechanism: string
	// the severity and hot path flag the recheck checks
	severity: InspectionFindingSeverity
	isOnHotPath: boolean
}

// what the rechecks read: the commit's snapshot and tree, the Topic's stored findings, and the checkpoint
export type RecheckInspectionFindingsOptions = {
	unchangedFiles?: ReadonlySet<string>
	signal?: AbortSignal
	reservedCents: number
	inspectionKind: InspectionKind
	litellmApiKey?: string
	// the commit's files, its tree, the stored findings, and the checkpoint
	snapshotFiles: Map<string, string>
	treeEntries: RepositoryTreeEntry[]
	storedFindings: RecheckableInspectionFinding[]
	checkpointStore: InspectionCheckpointStore
}

/**
 * Rechecks each stored finding that the finding pass did not report, and returns every result by the stored finding's
 * id, those of an earlier attempt among them. At the limit the calls stop, and the findings left keep their status.
 */
export async function recheckInspectionFindings({
	unchangedFiles,
	inspectionKind,
	litellmApiKey,
	snapshotFiles,
	treeEntries,
	storedFindings,
	checkpointStore,
	signal,
	reservedCents,
}: RecheckInspectionFindingsOptions): Promise<Record<string, InspectionRecheckResult>> {
	// the checkpoint holds the pass's reports and the limit that the architecture read shares with the rechecks
	const checkpoint = await checkpointStore.read()
	if (!checkpoint?.architecture) {
		throw new Error("the rechecks need the finding pass's checkpoint with its architecture read")
	}
	let rechecks = toBudgetedInspectionRechecks(checkpoint, checkpoint.architecture, inspectionKind, reservedCents)

	// the stored findings to recheck, fixed unverified ones first, with no result stored by an earlier attempt
	const reports = checkpoint.pass.findings
	const recheckedFindings = toRecheckedFindings({ storedFindings, reports, results: rechecks.results, unchangedFiles })
	const treePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path))
	let hasUnsavedResult = false

	for (const inspectionFinding of recheckedFindings) {
		// a result from local evidence needs no call, and a possibly moved finding keeps its status
		signal?.throwIfAborted()
		const fileText = snapshotFiles.get(inspectionFinding.filePath)
		const verifyStoredEvidenceResult = verifyStoredEvidence(
			inspectionFinding,
			fileText,
			treePaths,
			snapshotFiles,
			unchangedFiles,
		)
		if (verifyStoredEvidenceResult === "possiblyMoved") {
			continue
		}

		// a local result is saved with the next write
		if (verifyStoredEvidenceResult) {
			rechecks = toRechecksWithResult(rechecks, inspectionFinding.id, verifyStoredEvidenceResult)
			hasUnsavedResult = true
			continue
		}
		// Only verified local evidence can prove that a project adopted a change.
		if (fileText === undefined || skipModelRecheck(inspectionKind, rechecks)) {
			continue
		}

		// one call over the symbol's current lines
		const symbolLines = toRecheckSymbolLines({
			fileText,
			finding: inspectionFinding,
			snapshotFiles,
			inspectionKind,
			unchangedFiles,
		})
		const { prompt } = await buildFindingRecheckPrompt({ inspectionKind, finding: inspectionFinding, symbolLines })
		const call = await sendSchemaLockedInspectionCall({
			canSkipFailedInspectionRequest: true,
			inspectionKind,
			litellmApiKey,
			prompt,
			outputSchema: recheckOutput,
			signal,
		}).catch((error) => skipRecheck(error, checkpointStore, signal))
		// skip only this unanswered judgment.
		if (!call) {
			continue
		}
		rechecks = { ...rechecks, spentDollars: rechecks.spentDollars + call.dollars }

		// a refused or unreadable recheck stores no result, so the finding keeps its status
		if (call.output) {
			const modelRecheckResult = toModelRecheckResult({
				inspectionKind,
				finding: inspectionFinding,
				output: call.output,
				symbolLines,
			})
			rechecks = toRechecksWithResult(rechecks, inspectionFinding.id, modelRecheckResult)
		} else {
			reportError(new Error(`a recheck returned no result: ${call.stopReason}`), "inspection")
		}
		// the call's cost is charged with the write, and the results before it are saved with it
		await checkpointStore.write({ ...checkpoint, rechecks }, call.dollars)
		hasUnsavedResult = false
	}

	// the results made with no call since the last write
	if (hasUnsavedResult) {
		await checkpointStore.write({ ...checkpoint, rechecks }, 0)
	}
	return rechecks.results
}

// a model recheck's result: its severity within the kind's limit, and a Security hot path flag the recheck can clear
// but never set
function toModelRecheckResult({
	inspectionKind,
	finding: inspectionFinding,
	output: modelRecheckOutput,
	symbolLines,
}: {
	inspectionKind: InspectionKind
	finding: RecheckableInspectionFinding
	output: z.infer<typeof recheckOutput>
	symbolLines: SymbolLines
}): InspectionRecheckResult | undefined {
	// leave uncertain findings unchanged and keep the last complete baseline
	if (modelRecheckOutput.mechanismStatus === "uncertain") {
		return undefined
	}
	const findingLines = { filePath: inspectionFinding.filePath, linesText: symbolLines.text }
	return {
		mechanismStatus: modelRecheckOutput.mechanismStatus,
		severity: limitedSeverity(inspectionKind, inspectionFinding.findingType, modelRecheckOutput.severity, findingLines),
		isOnHotPath: modelRecheckOutput.isOnHotPath && (inspectionKind !== "security" || inspectionFinding.isOnHotPath),
		isCut: symbolLines.isCut,
	}
}

/**
 * Returns a Topic's stored findings in a status a recheck can change, oldest first.
 */
export async function loadRecheckableInspectionFindings(
	topicId: string,
	inspectionKind: InspectionKind,
): Promise<RecheckableInspectionFinding[]> {
	// Historical fixture findings cannot be verified against the selected files.
	const storedFindings = await db
		.select({
			id: inspectionFindings.id,
			fingerprint: inspectionFindings.fingerprint,
			status: inspectionFindings.status,
			filePath: inspectionFindings.filePath,
			symbolName: inspectionFindings.symbolName,
			findingType: inspectionFindings.findingType,
			qualityEvidence: inspectionFindings.qualityEvidence,
			startLine: inspectionFindings.startLine,
			endLine: inspectionFindings.endLine,
			mechanism: inspectionFindings.mechanism,
			severity: inspectionFindings.severity,
			isOnHotPath: inspectionFindings.isOnHotPath,
			fixGuidance: inspectionFindings.fixGuidance,
			evidenceDigest: inspectionFindings.evidenceDigest,
		})
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), inArray(inspectionFindings.status, [...RECHECKED_STATUSES])))
		.orderBy(inspectionFindings.createdAt)
	return inspectionKind === "upgrades"
		? storedFindings.filter((row) => !isPackageEvalFixturePath(row.filePath))
		: storedFindings
}

/**
 * Builds a recheck's prompt, with the stored finding and the symbol's current lines fenced.
 */
export async function buildFindingRecheckPrompt({
	inspectionKind,
	finding: inspectionFinding,
	symbolLines,
}: {
	inspectionKind: InspectionKind
	finding: Pick<
		RecheckableInspectionFinding,
		"filePath" | "symbolName" | "findingType" | "mechanism" | "severity" | "isOnHotPath"
	>
	symbolLines: SymbolLines
}): Promise<BuiltPrompt> {
	// the finding's fields, one a line, and the current lines with their line numbers
	const { filePath, symbolName, findingType, mechanism, severity, isOnHotPath } = inspectionFinding
	const findingText = [
		`file: ${filePath}`,
		`symbol: ${symbolName}`,
		`type: ${findingType}`,
		`mechanism: ${mechanism}`,
		`severity: ${severity}`,
		`isOnHotPath: ${isOnHotPath}`,
	]
	const [{ template, name, registryPrompt }, inspectionHotPathBlock, performanceControlsBlock] = await Promise.all([
		fetchPromptTemplate(inspectionKind === "security" ? "inspection-security-recheck" : "inspection-finding-recheck"),
		loadPromptFragment("inspection-hot-path"),
		loadPerformanceControlsBlock(inspectionKind),
	])
	const untrustedValues = { finding: findingText.join("\n"), symbolLines: symbolLines.text || "none" }
	const prompt = writePrompt(template, untrustedValues, {
		inspectionHotPathBlock,
		performanceControlsBlock,
		inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
	})
	return { prompt, name, registryPrompt }
}

/** A skipped judgment, even on unchanged code, cannot advance a successful read baseline. */
export async function hasCompleteRechecks(options: RecheckInspectionFindingsOptions): Promise<boolean> {
	// a pass, an architecture read and guidance that all finished
	const checkpoint = await options.checkpointStore.read()
	if (
		checkpoint?.pass.ending?.status !== "finished" ||
		checkpoint.architecture?.isArchitectureIncomplete ||
		checkpoint.isGuidanceIncomplete
	) {
		return false
	}

	// every stored finding has a result, and no result read a cut symbol
	const { storedFindings } = options
	const reports = checkpoint.pass.findings
	const results = checkpoint.rechecks?.results ?? {}
	// Tech Stack uses local evidence and the saved package coverage flag, with no model recheck required.
	if (options.inspectionKind !== "upgrades" && toRecheckedFindings({ storedFindings, reports, results }).length) {
		return false
	}
	return !Object.values(results).some((row) => row.isCut)
}

// the stored findings the pass did not report, in a status a recheck can change, that have no stored result, fixed
// unverified ones first
function toRecheckedFindings({
	storedFindings,
	reports,
	results,
	unchangedFiles,
}: {
	storedFindings: RecheckableInspectionFinding[]
	reports: VerifiedInspectionFinding[]
	results: Record<string, InspectionRecheckResult>
	unchangedFiles?: ReadonlySet<string>
}): RecheckableInspectionFinding[] {
	// the fingerprints the pass reported, with each report matched to a stored row
	const matchedReports = matchStoredInspectionFindings({ storedFindings, reports })
	const reportedFingerprints = new Set(matchedReports.map((report) => report.fingerprint))

	// the findings left to recheck, in a stable order: fixed unverified ones first, then the ones with a changed cited
	// file, which a Security recheck's limit reaches before the ones whose cited files are all unchanged
	const rechecked = storedFindings.filter(
		(inspectionFinding) =>
			RECHECKED_STATUSES.has(inspectionFinding.status) &&
			!reportedFingerprints.has(inspectionFinding.fingerprint) &&
			!results[inspectionFinding.id],
	)

	// the two sort keys, each 0 for a finding that goes first
	const toFixedUnverifiedOrder = (inspectionFinding: RecheckableInspectionFinding): number =>
		inspectionFinding.status === "fixedUnverified" ? 0 : 1
	const toChangedCitedFileOrder = (inspectionFinding: RecheckableInspectionFinding): number => {
		const citedPaths = [
			inspectionFinding.filePath,
			...(inspectionFinding.qualityEvidence?.sites ?? []).map(({ path: citedPath }) => citedPath),
		]
		return citedPaths.every((citedPath) => unchangedFiles?.has(citedPath)) ? 1 : 0
	}
	return rechecked.toSorted(
		(firstInspectionFinding, secondInspectionFinding) =>
			toFixedUnverifiedOrder(firstInspectionFinding) - toFixedUnverifiedOrder(secondInspectionFinding) ||
			toChangedCitedFileOrder(firstInspectionFinding) - toChangedCitedFileOrder(secondInspectionFinding),
	)
}

// Include related sites and rules in the same fenced text as the current symbol. A Security recheck of an incremental
// read also includes the changed files beside the finding's file, because a control added there can block its path.
function toRecheckSymbolLines({
	fileText,
	finding: inspectionFinding,
	snapshotFiles,
	inspectionKind,
	unchangedFiles,
}: {
	fileText: string
	finding: RecheckableInspectionFinding
	snapshotFiles: Map<string, string>
	inspectionKind: InspectionKind
	unchangedFiles?: ReadonlySet<string>
}): SymbolLines {
	// include the current supporting evidence in the same fence as the primary symbol
	const symbolLines = readSymbolLines({ fileText, ...inspectionFinding })
	if (inspectionFinding.qualityEvidence) {
		const { inspectionGuidanceEvidence, dependencies } = currentGuidanceEvidence(snapshotFiles, inspectionFinding)
		if (inspectionKind === "performance") {
			symbolLines.text += `\n${JSON.stringify(dependencies)}`
		}
		symbolLines.text += `\n${JSON.stringify(inspectionGuidanceEvidence)}`
	}

	// a Security finding's changed neighbor files, which only an incremental read can tell apart
	if (
		(inspectionKind === "security" || (inspectionKind === "performance" && inspectionFinding.qualityEvidence)) &&
		unchangedFiles
	) {
		symbolLines.text += toChangedNeighborLines(snapshotFiles, inspectionFinding.filePath, unchangedFiles)
	}
	return symbolLines
}

// the changed files that import a finding's file and then the ones it imports, up to four, each numbered like the
// symbol's lines and read to its 200th line
function toChangedNeighborLines(
	snapshotFiles: Map<string, string>,
	findingFilePath: string,
	unchangedFiles: ReadonlySet<string>,
): string {
	// the finding file's callers first, then its references, without the unchanged ones
	const findingMapFile = readSnapshotMapFiles(snapshotFiles).get(findingFilePath)
	const neighborPaths = [...(findingMapFile?.callers ?? []), ...(findingMapFile?.references ?? [])]
	const changedNeighborPaths = [...new Set(neighborPaths)]
		.filter((neighborPath) => neighborPath !== findingFilePath && !unchangedFiles.has(neighborPath))
		.slice(0, MAX_RECHECK_NEIGHBOR_FILES)

	// each changed neighbor's first lines under its path
	return changedNeighborPaths
		.map((neighborPath) => {
			const neighborFileText = snapshotFiles.get(neighborPath) ?? ""
			const neighborLines = readSymbolLines({
				fileText: neighborFileText,
				symbolName: MODULE_SYMBOL_NAME,
				startLine: 1,
				endLine: MAX_RECHECK_NEIGHBOR_LINES,
			})
			return `\n\nchanged file ${neighborPath}:\n${neighborLines.text}`
		})
		.join("")
}

function verifyStoredEvidence(
	inspectionFinding: RecheckableInspectionFinding,
	fileText: string | undefined,
	treePaths: Set<string>,
	snapshotFiles: Map<string, string>,
	unchangedFiles?: ReadonlySet<string>,
): InspectionRecheckResult | "possiblyMoved" | undefined {
	// An unselected site can still contain the original problem.
	if (
		inspectionFinding.qualityEvidence?.sites.some((site) => treePaths.has(site.path) && !snapshotFiles.has(site.path))
	) {
		return "possiblyMoved"
	}

	// a gone file or symbol is absent unless a namesake elsewhere may be the same code
	if (
		!treePaths.has(inspectionFinding.filePath) ||
		(fileText !== undefined && !holdsFindingSymbol(fileText, inspectionFinding))
	) {
		// A matching name elsewhere can be a move or an unrelated namesake. Neither proves a fix.
		if (inspectionFinding.symbolName === MODULE_SYMBOL_NAME) {
			return "possiblyMoved"
		}

		// a namesake in another file may be the moved code
		for (const text of snapshotFiles.values()) {
			if (holdsFindingSymbol(text, inspectionFinding)) {
				return "possiblyMoved"
			}
		}
		return { mechanismStatus: "absent", isCut: false }
	}
	// Compare every retained issue with the pinned implementation. Manual fix claims always get a fresh judgment.
	if (fileText !== undefined && hasUnchangedEvidence(inspectionFinding, snapshotFiles, unchangedFiles)) {
		return {
			mechanismStatus: "present",
			isCut: false,
			severity: inspectionFinding.severity,
			isOnHotPath: inspectionFinding.isOnHotPath,
		}
	}
}
function hasUnchangedEvidence(
	inspectionFinding: RecheckableInspectionFinding,
	snapshotFiles: Map<string, string>,
	unchangedFiles?: ReadonlySet<string>,
): boolean {
	return Boolean(
		unchangedFiles?.has(inspectionFinding.filePath) &&
			inspectionFinding.status !== "fixedUnverified" &&
			inspectionFinding.fixGuidance &&
			inspectionFinding.evidenceDigest === currentGuidanceEvidence(snapshotFiles, inspectionFinding).digest,
	)
}

// check whether a file still names a finding's symbol. a top-level finding always goes to the call
function holdsFindingSymbol(fileText: string, inspectionFinding: RecheckableInspectionFinding): boolean {
	return (
		inspectionFinding.symbolName === MODULE_SYMBOL_NAME ||
		holdsSymbolName({ text: fileText, symbolName: inspectionFinding.symbolName })
	)
}

// the rechecks with one more result
function toRechecksWithResult(
	rechecks: InspectionRechecks,
	findingId: string,
	result: InspectionRecheckResult | undefined,
): InspectionRechecks {
	if (!result) {
		return rechecks
	}
	return { ...rechecks, results: { ...rechecks.results, [findingId]: result } }
}

// A retry may have a smaller reservation or guidance already charged to this read.
function toBudgetedInspectionRechecks(
	{ rechecks: priorRechecks, pass: { spentDollars }, guidanceDollars = 0 }: InspectionCheckpoint,
	architecture: NonNullable<InspectionCheckpoint["architecture"]>,
	inspectionKind: InspectionKind,
	reservedCents: number,
): InspectionRechecks {
	const { sharedLimitDollars, dollars: architectureDollars } = architecture
	const rechecks: InspectionRechecks = priorRechecks ?? {
		limitDollars: Math.max(0, sharedLimitDollars - architectureDollars),
		spentDollars: 0,
		results: {},
	}

	// Never restore a larger recheck allowance than the current reservation supports.
	const spentCents = Math.ceil(spentDollars * 100)
	const limit = toArchitectureAndRecheckLimitCents({ inspectionKind, reservedCents, spentCents }) / 100
	const leftDollars = Math.min(limit, sharedLimitDollars) - architectureDollars - guidanceDollars

	// a Security incremental read rechecks its findings whatever file changed, so its rechecks keep half of what is left
	// for the guidance that the pass's new reports need to publish
	const recheckDollars = inspectionKind === "security" ? leftDollars / 2 : leftDollars
	return { ...rechecks, limitDollars: Math.max(0, Math.min(rechecks.limitDollars, recheckDollars)) }
}

function skipRecheck(error: unknown, store: InspectionCheckpointStore, signal?: AbortSignal): null {
	// preserve cancellation and the legacy retry path.
	signal?.throwIfAborted()
	if (!store.flush) {
		throw error
	}
	return null
}

function skipModelRecheck(kind: InspectionKind, rechecks: InspectionRechecks): boolean {
	return kind === "upgrades" || rechecks.spentDollars >= rechecks.limitDollars
}
