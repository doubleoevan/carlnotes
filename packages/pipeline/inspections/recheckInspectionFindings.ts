// Recheck previously reported findings at the pinned commit. Local evidence can prove an absence.
// Skip files outside the snapshot and keep unresolved findings open. Save each paid result with its cost.
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { isPackageEvalFixturePath } from "@carlnotes/contracts/inspectionPackageChanges"
import {
	INSPECTION_KIND_NAMES,
	type InspectionFindingSeverity,
	type InspectionFindingStatus,
	type InspectionFindingType,
	inspectionFindingSeverities,
	MODULE_SYMBOL_NAME,
} from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import { type BuiltPrompt, fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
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
import { currentGuidanceEvidence } from "./inspectionGuidance"
import type { RepositoryTreeEntry } from "./repositoryReader"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { cappedSeverity, type VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the stored statuses a recheck can change. a fixed or dismissed finding that is not reported stays as it is
const RECHECKED_STATUSES = new Set<InspectionFindingStatus>(["fixedUnverified", "open", "reopened"])

// a recheck's output
const recheckOutput = z.strictObject({
	mechanismStatus: z.enum(["present", "absent"]),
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
	const findings = toRecheckedFindings({ storedFindings, reports, results: rechecks.results })
	const treePaths = new Set(treeEntries.map((treeEntry) => treeEntry.path))
	let hasUnsavedResult = false
	for (const finding of findings) {
		signal?.throwIfAborted()
		const fileText = snapshotFiles.get(finding.filePath)
		const result = verifyStoredEvidence(finding, fileText, treePaths, snapshotFiles, unchangedFiles)
		if (result === "possiblyMoved") {
			continue
		}
		if (result) {
			rechecks = toRechecksWithResult(rechecks, finding.id, result)
			hasUnsavedResult = true
			continue
		}
		// Only verified local evidence can prove that a project adopted a change.
		if (inspectionKind === "upgrades" || fileText === undefined || rechecks.spentDollars >= rechecks.limitDollars) {
			continue
		}

		// one call over the symbol's current lines
		const symbolLines = recheckLines(fileText, finding, snapshotFiles)
		const { prompt } = await buildFindingRecheckPrompt({ inspectionKind, finding, symbolLines })
		const call = await sendSchemaLockedInspectionCall({
			canSkipFailedInspectionRequest: true,
			inspectionKind,
			litellmApiKey,
			prompt,
			outputSchema: recheckOutput,
			signal,
		})
		rechecks = { ...rechecks, spentDollars: rechecks.spentDollars + call.dollars }

		// a refused or unreadable recheck stores no result, so the finding keeps its status
		if (call.output) {
			const result = {
				...call.output,
				severity: cappedSeverity(inspectionKind, finding.findingType, call.output.severity),
				isCut: symbolLines.isCut,
			}
			rechecks = toRechecksWithResult(rechecks, finding.id, result)
		} else if (call.dollars) {
			reportError(new Error(`a recheck returned no result: ${call.stopReason}`), "inspection")
		} else {
			// A skipped request changes nothing. Keep earlier results for the next write.
			continue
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
	finding,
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
	const { filePath, symbolName, findingType, mechanism, severity, isOnHotPath } = finding
	const findingText = [
		`file: ${filePath}`,
		`symbol: ${symbolName}`,
		`type: ${findingType}`,
		`mechanism: ${mechanism}`,
		`severity: ${severity}`,
		`isOnHotPath: ${isOnHotPath}`,
	]
	const [{ template, name, registryPrompt }, inspectionHotPathBlock] = await Promise.all([
		fetchPromptTemplate("inspection-finding-recheck"),
		loadPromptFragment("inspection-hot-path"),
	])
	const untrustedValues = { finding: findingText.join("\n"), symbolLines: symbolLines.text || "none" }
	const prompt = writePrompt(template, untrustedValues, {
		inspectionHotPathBlock,
		inspectionKindName: INSPECTION_KIND_NAMES[inspectionKind],
	})
	return { prompt, name, registryPrompt }
}

/** A skipped judgment, even on unchanged code, cannot advance a successful read baseline. */
export async function hasCompleteRechecks(options: RecheckInspectionFindingsOptions): Promise<boolean> {
	const checkpoint = await options.checkpointStore.read()
	if (
		checkpoint?.pass.ending?.status !== "finished" ||
		checkpoint.architecture?.isArchitectureIncomplete ||
		checkpoint.isGuidanceIncomplete
	) {
		return false
	}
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
}: {
	storedFindings: RecheckableInspectionFinding[]
	reports: VerifiedInspectionFinding[]
	results: Record<string, InspectionRecheckResult>
}): RecheckableInspectionFinding[] {
	// the fingerprints the pass reported, with each report matched to a stored row
	const matchedReports = matchStoredInspectionFindings({ storedFindings, reports })
	const reportedFingerprints = new Set(matchedReports.map((report) => report.fingerprint))

	// the findings left to recheck, in a stable order with fixed unverified ones first
	const rechecked = storedFindings.filter(
		(finding) =>
			RECHECKED_STATUSES.has(finding.status) && !reportedFingerprints.has(finding.fingerprint) && !results[finding.id],
	)
	const isFixedUnverified = (finding: RecheckableInspectionFinding): number =>
		finding.status === "fixedUnverified" ? 0 : 1
	return rechecked.toSorted((a, b) => isFixedUnverified(a) - isFixedUnverified(b))
}

// Include related sites and rules in the same fenced text as the current symbol.
function recheckLines(
	fileText: string,
	finding: RecheckableInspectionFinding,
	snapshotFiles: Map<string, string>,
): SymbolLines {
	const symbolLines = readSymbolLines({ fileText, ...finding })
	if (finding.qualityEvidence) {
		const { quality: qualityGuidanceEvidence } = currentGuidanceEvidence(snapshotFiles, finding)
		symbolLines.text += `\n${JSON.stringify(qualityGuidanceEvidence)}`
	}
	return symbolLines
}

function verifyStoredEvidence(
	finding: RecheckableInspectionFinding,
	fileText: string | undefined,
	treePaths: Set<string>,
	snapshotFiles: Map<string, string>,
	unchangedFiles?: ReadonlySet<string>,
): InspectionRecheckResult | "possiblyMoved" | undefined {
	// An unselected site can still contain the original problem.
	if (finding.qualityEvidence?.sites.some((site) => treePaths.has(site.path) && !snapshotFiles.has(site.path))) {
		return "possiblyMoved"
	}
	if (!treePaths.has(finding.filePath) || (fileText !== undefined && !holdsFindingSymbol(fileText, finding))) {
		// A matching name elsewhere can be a move or an unrelated namesake. Neither proves a fix.
		if (finding.symbolName === MODULE_SYMBOL_NAME) {
			return "possiblyMoved"
		}
		for (const text of snapshotFiles.values()) {
			if (holdsFindingSymbol(text, finding)) {
				return "possiblyMoved"
			}
		}
		return { mechanismStatus: "absent", isCut: false }
	}
	// Compare every retained issue with the pinned implementation. Manual fix claims always get a fresh judgment.
	if (fileText !== undefined && hasUnchangedEvidence(finding, snapshotFiles, unchangedFiles)) {
		return { mechanismStatus: "present", isCut: false, severity: finding.severity, isOnHotPath: finding.isOnHotPath }
	}
}
function hasUnchangedEvidence(
	finding: RecheckableInspectionFinding,
	snapshotFiles: Map<string, string>,
	unchangedFiles?: ReadonlySet<string>,
): boolean {
	return Boolean(
		unchangedFiles?.has(finding.filePath) &&
			finding.status !== "fixedUnverified" &&
			finding.fixGuidance &&
			finding.evidenceDigest === currentGuidanceEvidence(snapshotFiles, finding).digest,
	)
}

// check whether a file still names a finding's symbol. a top-level finding always goes to the call
function holdsFindingSymbol(fileText: string, finding: RecheckableInspectionFinding): boolean {
	return (
		finding.symbolName === MODULE_SYMBOL_NAME || holdsSymbolName({ text: fileText, symbolName: finding.symbolName })
	)
}

// the rechecks with one more result
function toRechecksWithResult(
	rechecks: InspectionRechecks,
	findingId: string,
	result: InspectionRecheckResult,
): InspectionRechecks {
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
	return {
		...rechecks,
		limitDollars: Math.max(
			0,
			Math.min(rechecks.limitDollars, Math.min(limit, sharedLimitDollars) - architectureDollars - guidanceDollars),
		),
	}
}
