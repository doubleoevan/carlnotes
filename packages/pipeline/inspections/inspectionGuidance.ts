import { createHash } from "node:crypto"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	FINDING_TYPE_SUBJECTS,
	isPerformanceControlSubject,
	type performanceControlSubjects,
} from "@carlnotes/contracts/inspections"
import { withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { fetchPromptTemplate, type PromptName } from "@carlnotes/models/prompts/fetch"
import { loadPerformanceControlsBlock, loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionCheckpoint, InspectionRecheckResult } from "./inspectionCheckpoint"
import { matchStoredInspectionFindings, readSymbolLines } from "./inspectionFindingFingerprint"
import { collectPerformanceCallPaths } from "./inspectionReadDecision"
import { buildInspectionMap, type InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { isPerformanceControlPath } from "./inspectionStaticChecks"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import { findFileSecretValues, redactInspectionSecretValues } from "./secretValues"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// the guidance prompt of a kind with its own, and Performance's for the rest
const GUIDANCE_PROMPT_NAMES: Partial<Record<InspectionKind, PromptName>> = {
	quality: "prepare-quality-guidance",
	security: "prepare-security-guidance",
}

// Reuse a parsed map only while the caller retains this exact snapshot, never across accounts.
const indexes = new WeakMap<Map<string, string>, Map<string, InspectionRepositoryMap["files"][number]>>()

/**
 * Returns a snapshot's map files by path, parsed once per snapshot.
 */
export function readSnapshotMapFiles(
	snapshot: Map<string, string>,
): Map<string, InspectionRepositoryMap["files"][number]> {
	const snapshotMapFiles =
		indexes.get(snapshot) ?? new Map(buildInspectionMap(snapshot).files.map((mapFile) => [mapFile.path, mapFile]))
	indexes.set(snapshot, snapshotMapFiles)
	return snapshotMapFiles
}

export function guidanceEvidence(
	snapshot: Map<string, string>,
	inspectionGuidanceInput: Pick<InspectionGuidanceInput, "filePath" | "symbolName" | "startLine" | "endLine">,
): {
	digest: string
	lines: ReturnType<typeof readSymbolLines>
	dependencies: { path: string; line: number; source: string }[]
} {
	// the finding's file
	const fileText = snapshot.get(inspectionGuidanceInput.filePath)
	if (fileText === undefined) {
		throw new Error("Missing evidence for inspection guidance")
	}

	// the snapshot's map, parsed once per snapshot
	const entries = readSnapshotMapFiles(snapshot)

	// the symbol's lines
	const lines = readSymbolLines({ fileText, ...inspectionGuidanceInput })

	// the symbol's whole declaration if the map knows it
	const file = entries.get(inspectionGuidanceInput.filePath)
	const subject = file?.symbols.find((symbol) => symbol.name === inspectionGuidanceInput.symbolName)
	const source = subject
		? fileText
				.split("\n")
				.slice(subject.line - 1, subject.endLine)
				.join("\n")
		: lines.text

	// Include called implementations. A changed helper can alter an unchanged caller's diagnosis.
	const dependencySources: { path: string; line: number; source: string }[] = []
	for (const path of file?.references ?? []) {
		const dependency = entries.get(path)
		const text = snapshot.get(path)
		if (!text || !dependency) {
			continue
		}

		// each exported symbol the declaration calls, up to six
		for (const symbol of dependency.symbols) {
			if (!symbol.exported || !source.includes(`${symbol.name}(`) || dependencySources.length >= 6) {
				continue
			}
			dependencySources.push({
				path,
				line: symbol.line,
				source: text
					.split("\n")
					.slice(symbol.line - 1, Math.min(symbol.endLine, symbol.line + 79))
					.join("\n")
					.slice(0, 4000),
			})
		}
	}

	// the digest of the declaration and its dependencies
	const digest = createHash("sha256")
		.update(JSON.stringify([source, dependencySources.map(({ path, source }) => [path, source])]))
		.digest("hex")
	return { digest, lines, dependencies: dependencySources }
}

type InspectionGuidanceInput = VerifiedInspectionFinding | RecheckableInspectionFinding
type Judgment = { failure?: string; confirmed: boolean | null; guidance: string; digest: string; dollars: number }
const outputSchema = z.object({ confirmed: z.boolean(), guidance: z.string().max(12000) })

/**
 * Builds the evidence shared by guidance reuse, rechecks and independent confirmation.
 */
export function currentGuidanceEvidence(
	snapshotFiles: Map<string, string>,
	inspectionGuidanceInput: InspectionGuidanceInput,
): ReturnType<typeof guidanceEvidence> & { inspectionGuidanceEvidence?: unknown; quotedControlPaths: string[] } {
	const { lines, digest: primaryDigest, dependencies } = guidanceEvidence(snapshotFiles, inspectionGuidanceInput)
	// Bind prepared advice to every cited site and applicable policy, including unchanged callers.
	const storedInspectionFindingEvidence = inspectionGuidanceInput.qualityEvidence
	const allCitedSites = storedInspectionFindingEvidence?.sites.map(({ path, line }) => ({
		path,
		line,
		source: snapshotFiles
			.get(path)
			?.split("\n")
			.slice(Math.max(0, line - 4), line + 3)
			.join("\n")
			.slice(0, 1200),
	}))

	// Bind both directions of the call path and deployment settings, even when the primary lines did not move.
	const subject = FINDING_TYPE_SUBJECTS[inspectionGuidanceInput.findingType]
	const shouldCollectPerformanceControlEvidence = isPerformanceControlSubject(subject)
	const performanceControlEvidence = shouldCollectPerformanceControlEvidence
		? collectPerformanceControlEvidence(snapshotFiles, inspectionGuidanceInput, subject)
		: []
	// the written rules whose scope holds a cited site
	const applicableRulebookEntries =
		storedInspectionFindingEvidence && !shouldCollectPerformanceControlEvidence
			? readInspectionRulebook(snapshotFiles).filter(
					(rulebookEntry) =>
						!rulebookEntry.scope || allCitedSites?.some((site) => site.path.startsWith(`${rulebookEntry.scope}/`)),
				)
			: undefined
	const inspectionGuidanceEvidence = shouldCollectPerformanceControlEvidence
		? {
				sites: allCitedSites,
				controls: performanceControlEvidence.filter((row) => row.source),
				subject,
				findingType: inspectionGuidanceInput.findingType,
			}
		: storedInspectionFindingEvidence
			? { ...storedInspectionFindingEvidence, sites: allCitedSites, rules: applicableRulebookEntries?.slice(0, 12) }
			: undefined

	// the digest binds the cited sites, the rules and the mechanism too
	const digest = inspectionGuidanceEvidence
		? createHash("sha256")
				.update(
					JSON.stringify([
						primaryDigest,
						...(shouldCollectPerformanceControlEvidence
							? [performanceControlEvidence.map(({ path, hash }) => [path, hash])]
							: []),
						inspectionGuidanceEvidence,
						applicableRulebookEntries?.map((rulebookEntry) => rulebookEntry.digest),
						inspectionGuidanceInput.mechanism,
					]),
				)
				.digest("hex")
		: primaryDigest
	return {
		lines,
		digest,
		dependencies,
		inspectionGuidanceEvidence,
		quotedControlPaths: performanceControlEvidence.filter(({ source }) => source).map(({ path }) => path),
	}
}

// A retained digest belongs to this owner's stored inspectionGuidanceInput. Never cache by source hash across repositories.
async function judge(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	inspectionGuidanceInput: InspectionGuidanceInput,
	priorInspectionGuidanceInput?: InspectionGuidanceInput,
): Promise<Judgment> {
	const { snapshotFiles, signal, inspectionKind, litellmApiKey } = options
	const { lines, digest, dependencies, inspectionGuidanceEvidence, quotedControlPaths } = currentGuidanceEvidence(
		snapshotFiles,
		inspectionGuidanceInput,
	)
	// A removed supporting file can invalidate both a decision and the proposed fix.
	if (
		inspectionKind === "performance" &&
		inspectionGuidanceInput.qualityEvidence?.sites.some(({ path }) => !snapshotFiles.has(path))
	) {
		return { confirmed: null, guidance: "", digest, dollars: 0 }
	}
	const saved = [inspectionGuidanceInput, priorInspectionGuidanceInput].find(
		(row) => row?.evidenceDigest === digest && row.fixGuidance,
	)
	if (saved?.fixGuidance) {
		return { confirmed: true, guidance: saved.fixGuidance, digest, dollars: 0 }
	}
	// Reusing signed-off guidance needs no model allowance, even at the recheck limit.
	if (!canPrepare(checkpoint)) {
		return { confirmed: null, guidance: "", digest, dollars: 0 }
	}

	// Send only the cited evidence and proposed mechanism, fenced as repository data.
	const { filePath, symbolName, mechanism, findingType } = inspectionGuidanceInput
	const [{ template: promptTemplate }, performanceControlsBlock, fixGuidanceBlock] = await Promise.all([
		fetchPromptTemplate(GUIDANCE_PROMPT_NAMES[inspectionKind] ?? "prepare-inspection-guidance"),
		loadPerformanceControlsBlock(inspectionKind),
		loadPromptFragment("inspection-fix-guidance"),
	])
	const prompt = writePrompt(
		promptTemplate,
		{
			evidence: JSON.stringify({
				filePath,
				symbolName,
				mechanism,
				findingType,
				lines,
				dependencies,
				inspectionGuidanceEvidence,
			}),
		},
		{ performanceControlsBlock, fixGuidanceBlock },
	)
	const call = await withInspectionStep("guidance", () =>
		sendSchemaLockedInspectionCall({
			canSkipFailedInspectionRequest: true,
			inspectionKind,
			litellmApiKey,
			role: "inspection",
			prompt,
			outputSchema,
			signal,
		}),
	)
	// Guidance keeps no secret value of a file its evidence quotes
	const preparedGuidance = call.output?.guidance.trim() ?? ""
	const evidencePaths = [
		filePath,
		...quotedControlPaths,
		...dependencies.map(({ path: dependencyPath }) => dependencyPath),
	]
	return {
		failure: call.outputIssues.map((issue) => issue.path.join(".")).join(",") || call.stopReason || "missing output",
		confirmed: call.output?.confirmed ?? null,
		guidance: redactInspectionSecretValues(
			inspectionKind,
			preparedGuidance,
			toEvidenceSecretValues(snapshotFiles, evidencePaths, inspectionGuidanceInput),
		),
		digest,
		dollars: call.dollars,
	}
}

// Protect saved guidance even when it repeats a value outside its original assignment.
function toEvidenceSecretValues(
	snapshotFiles: Map<string, string>,
	evidencePaths: string[],
	inspectionGuidanceInput: InspectionGuidanceInput,
): string[] {
	const citedPaths = (inspectionGuidanceInput.qualityEvidence?.sites ?? []).map(({ path: citedPath }) => citedPath)
	return findFileSecretValues(snapshotFiles, [...evidencePaths, ...citedPaths])
}

// save the charge even when a response cannot confirm this finding
async function saveJudgment(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	judgment: Judgment,
): Promise<void> {
	// keep the last complete baseline if any judgment was skipped
	if (judgment.confirmed === null || (judgment.confirmed && !judgment.guidance)) {
		checkpoint.isGuidanceIncomplete = true
		if (judgment.failure) {
			reportError(new Error(`Incomplete guidance response (${judgment.failure})`), "inspection")
		}
	}

	// flush skipped judgments together after the loop when no charge or reusable guidance needs saving
	if (judgment.confirmed === null && !judgment.dollars) {
		return
	}
	checkpoint.guidanceDollars = (checkpoint.guidanceDollars ?? 0) + judgment.dollars
	await options.checkpointStore.write(checkpoint, judgment.dollars)
}

// whether the shared limit has room left after guidance, the architecture read and the rechecks
function canPrepare(checkpoint: InspectionCheckpoint): boolean {
	const available = checkpoint.architecture?.sharedLimitDollars ?? 0
	// the dollars spent so far against the shared limit
	return (
		(checkpoint.guidanceDollars ?? 0) +
			(checkpoint.architecture?.dollars ?? 0) +
			(checkpoint.rechecks?.spentDollars ?? 0) <
		available
	)
}

// refresh the guidance of a present recheck result that has none yet
async function refreshRecheck(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	finding: RecheckableInspectionFinding,
	result: InspectionRecheckResult,
): Promise<void> {
	// An incomplete or disputed recheck cannot reopen a marked fix.
	const subject = FINDING_TYPE_SUBJECTS[finding.findingType]
	const discardRecheckResult = (): void => {
		// clear the saved recheck
		if (checkpoint.rechecks) {
			delete checkpoint.rechecks.results[finding.id]
		}
		checkpoint.isGuidanceIncomplete = true
	}
	// discard a truncated performance result
	if (result.isCut && isPerformanceControlSubject(subject)) {
		discardRecheckResult()
		return
	}
	// check the mechanism status
	if (result.mechanismStatus !== "present" || result.isCut || result.evidenceDigest) {
		return
	}

	// keep confirmed guidance with its digest
	const judgment = await judge(options, checkpoint, finding)
	if (judgment.confirmed && judgment.guidance) {
		// save confirmed guidance and evidence
		result.fixGuidance = judgment.guidance
		result.evidenceDigest = judgment.digest
	} else if (isPerformanceControlSubject(subject)) {
		// discard the unconfirmed performance result
		discardRecheckResult()
	}
	await saveJudgment(options, checkpoint, judgment)
}

/** Confirm new reports at xhigh and refresh existing guidance only when the evidence changes. */
export async function prepareInspectionGuidance(options: RecheckInspectionFindingsOptions): Promise<void> {
	// Tech Stack keeps the verified fix from its finder and skips model-generated guidance.
	if (options.inspectionKind === "upgrades") {
		return
	}
	const { storedFindings, checkpointStore } = options
	const checkpoint = await checkpointStore.read()
	if (!checkpoint?.architecture) {
		throw new Error("Missing inspection evidence")
	}

	// judge each new report, matched to its stored row
	const reports = matchStoredInspectionFindings({ storedFindings, reports: checkpoint.pass.findings })
	const stored = new Map(storedFindings.map((row) => [row.fingerprint, row]))
	checkpoint.pass.findings = reports
	for (const report of reports) {
		options.signal?.throwIfAborted()
		if (report.evidenceDigest) {
			continue
		}

		// keep confirmed guidance, and drop a report without it
		const decision = await judge(options, checkpoint, report, stored.get(report.fingerprint))
		if (decision.confirmed && decision.guidance) {
			report.fixGuidance = decision.guidance
			report.evidenceDigest = decision.digest
		} else {
			// publish only confirmed findings with usable guidance
			checkpoint.pass.findings = checkpoint.pass.findings.filter(
				(verifiedInspectionFinding) => verifiedInspectionFinding !== report,
			)
		}
		await saveJudgment(options, checkpoint, decision)
	}
	// A recheck without a fresh report may still have changed the affected code.
	for (const finding of storedFindings) {
		options.signal?.throwIfAborted()
		const result = checkpoint.rechecks?.results[finding.id]
		if (result) {
			await refreshRecheck(options, checkpoint, finding, result)
		}
	}

	// persist any remaining exclusions, including a read that had no guidance budget
	if (checkpoint.isGuidanceIncomplete) {
		await checkpointStore.write(checkpoint, 0)
	}
}

// Use the already parsed map and keep control excerpts bounded independently of the surrounding symbol.
function collectPerformanceControlEvidence(
	snapshotFiles: Map<string, string>,
	inspectionGuidanceInput: InspectionGuidanceInput,
	subject: (typeof performanceControlSubjects)[number],
): { path: string; hash?: string; source?: string }[] {
	const performanceControlEvidence: { path: string; hash?: string; source?: string }[] = []

	const entries = readSnapshotMapFiles(snapshotFiles)
	const paths = collectPerformanceCallPaths(
		[
			inspectionGuidanceInput.filePath,
			...(inspectionGuidanceInput.qualityEvidence?.sites ?? []).map((site) => site.path),
		],
		entries,
	)
	for (const path of entries.keys()) {
		if (isPerformanceControlPath(path, subject, snapshotFiles.get(path))) {
			paths.add(path)
		}
	}

	// Keep focused excerpts bounded. Hash every relevant file even when its excerpt would not fit.
	let remainingCharacters = 24000
	for (const path of paths) {
		// redact excerpts within the remaining budget
		const excerpt =
			remainingCharacters > 0
				? redactInspectionSecretValues("performance", snapshotFiles.get(path) ?? "")
						.split("\n")
						// select lines about performance controls
						.filter(
							(line) =>
								/budget|reserv|cost|token|deadline|timeout|signal|abort|heartbe|checkpoint|resume|cach|compact|truncat|limit|retry|semaphore|recover|backoff|parallel|concurr|slots|queue|worker|demand|scal|alert|drain|deploy|grace|replica|service/i.test(
									line,
								) || line.includes(inspectionGuidanceInput.symbolName),
						)
						.join("\n")
						.slice(0, Math.min(remainingCharacters, 2800))
				: undefined
		// debit the excerpt length
		if (excerpt) {
			remainingCharacters -= excerpt.length
		}
		// record evidence for this path
		performanceControlEvidence.push({ path, hash: entries.get(path)?.hash, source: excerpt || undefined })
	}

	return performanceControlEvidence
}
