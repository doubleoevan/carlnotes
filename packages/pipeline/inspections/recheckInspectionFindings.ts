// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	type InspectionFindingSeverity,
	type InspectionFindingStatus,
	inspectionFindingSeverities,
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
import { matchStoredInspectionFindings, type SymbolLines } from "./inspectionFindingFingerprint"
import { readSnapshotEvidence, type SnapshotEvidence } from "./inspectionGuidanceEvidence"
import { toRecheckSymbolLines, verifyStoredEvidence } from "./inspectionRecheckEvidence"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { redactInspectionModelFiles } from "./secretValues"
import { limitedSeverity, type VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the stored statuses a recheck can change. a fixed or dismissed finding that is not reported stays as it is
const RECHECKED_STATUSES = new Set<InspectionFindingStatus>(["fixedUnverified", "open", "reopened"])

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
	if (!recheckedFindings.length) {
		return rechecks.results
	}

	// every finding is checked against one read of the snapshot
	const snapshotEvidence = await readSnapshotEvidence({ snapshotFiles, inspectionKind, signal })
	for (const inspectionFinding of recheckedFindings) {
		// a result from local evidence needs no call, and a possibly moved finding keeps its status
		signal?.throwIfAborted()
		const fileText = snapshotFiles.get(inspectionFinding.filePath)
		const verifyStoredEvidenceResult = verifyStoredEvidence(
			inspectionFinding,
			fileText,
			treePaths,
			snapshotEvidence,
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

		// send the model recheck. a call that fails skips only this judgment
		const modelRecheck = await sendModelRecheck({
			inspectionKind,
			inspectionFinding,
			snapshotEvidence,
			unchangedFiles,
			litellmApiKey,
			signal,
		}).catch((error) => skipRecheck(error, checkpointStore, signal))
		if (!modelRecheck) {
			continue
		}

		// a refused or unreadable recheck stores no result, so the finding keeps its status
		rechecks = { ...rechecks, spentDollars: rechecks.spentDollars + modelRecheck.dollars }
		if (modelRecheck.result) {
			rechecks = toRechecksWithResult(rechecks, inspectionFinding.id, modelRecheck.result)
		}
		// the call's cost is charged with the write, and the results before it are saved with it
		await checkpointStore.write({ ...checkpoint, rechecks }, modelRecheck.dollars)
		hasUnsavedResult = false
	}

	// the results made with no call since the last write
	if (hasUnsavedResult) {
		await checkpointStore.write({ ...checkpoint, rechecks }, 0)
	}
	return rechecks.results
}

type SendModelRecheckOptions = Pick<
	RecheckInspectionFindingsOptions,
	"inspectionKind" | "litellmApiKey" | "unchangedFiles" | "signal"
> & { inspectionFinding: RecheckableInspectionFinding; snapshotEvidence: SnapshotEvidence }

// one call over the symbol's current lines with the secret values masked, and the call's cost
async function sendModelRecheck({
	inspectionKind,
	inspectionFinding,
	snapshotEvidence,
	unchangedFiles,
	litellmApiKey,
	signal,
}: SendModelRecheckOptions): Promise<{ dollars: number; result?: InspectionRecheckResult }> {
	// write the prompt from the masked files
	const safeFiles = redactInspectionModelFiles(inspectionKind, snapshotEvidence.snapshotFiles)
	const symbolLines = toRecheckSymbolLines({
		fileText: safeFiles.get(inspectionFinding.filePath) as string,
		finding: inspectionFinding,
		snapshotEvidence: { ...snapshotEvidence, snapshotFiles: safeFiles },
		inspectionKind,
		unchangedFiles,
	})
	const { prompt } = await buildFindingRecheckPrompt({ inspectionKind, finding: inspectionFinding, symbolLines })
	const { output, dollars, stopReason } = await sendSchemaLockedInspectionCall({
		canSkipFailedInspectionRequest: true,
		inspectionKind,
		litellmApiKey,
		prompt,
		outputSchema: recheckOutput,
		signal,
	})

	// report a call that returned no result
	if (!output) {
		reportError(new Error(`a recheck returned no result: ${stopReason}`), "inspection")
		return { dollars }
	}
	return { dollars, result: toModelRecheckResult({ inspectionKind, finding: inspectionFinding, output, symbolLines }) }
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

/**
 * Checks whether every recheck finished. A skipped judgment cannot advance the read baseline even on unchanged code.
 */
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
