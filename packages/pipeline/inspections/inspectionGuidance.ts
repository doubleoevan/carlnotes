import { createHash } from "node:crypto"
import { withInspectionStep } from "@carlnotes/models/inspectionModelCalls"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { reportError } from "@carlnotes/server/monitoring"
import { z } from "zod"
import type { InspectionCheckpoint, InspectionRecheckResult } from "./inspectionCheckpoint"
import { matchStoredInspectionFindings, readSymbolLines } from "./inspectionFindingFingerprint"
import { buildInspectionMap, type InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import type { RecheckableInspectionFinding, RecheckInspectionFindingsOptions } from "./recheckInspectionFindings"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

// Reuse a parsed map only while the caller retains this exact snapshot, never across accounts.
const indexes = new WeakMap<Map<string, string>, Map<string, InspectionRepositoryMap["files"][number]>>()
export function guidanceEvidence(
	snapshot: Map<string, string>,
	inspectionGuidanceInput: Pick<InspectionGuidanceInput, "filePath" | "symbolName" | "startLine" | "endLine">,
): {
	digest: string
	lines: ReturnType<typeof readSymbolLines>
	dependencies: { path: string; line: number; source: string }[]
} {
	const fileText = snapshot.get(inspectionGuidanceInput.filePath)
	if (fileText === undefined) {
		throw new Error("Missing evidence for inspection guidance")
	}
	let entries = indexes.get(snapshot)
	if (!entries) {
		entries = new Map(buildInspectionMap(snapshot).files.map((file) => [file.path, file]))
		indexes.set(snapshot, entries)
	}
	const lines = readSymbolLines({ fileText, ...inspectionGuidanceInput })
	const file = entries.get(inspectionGuidanceInput.filePath)
	const subject = file?.symbols.find((symbol) => symbol.name === inspectionGuidanceInput.symbolName)
	const source = subject
		? fileText
				.split("\n")
				.slice(subject.line - 1, subject.endLine)
				.join("\n")
		: lines.text
	const dependencies: { path: string; line: number; source: string }[] = []
	// Include called implementations. A changed helper can alter an unchanged caller's diagnosis.
	for (const path of file?.references ?? []) {
		const dependency = entries.get(path)
		const text = snapshot.get(path)
		if (!text || !dependency) {
			continue
		}
		for (const symbol of dependency.symbols) {
			if (!symbol.exported || !source.includes(`${symbol.name}(`) || dependencies.length >= 6) {
				continue
			}
			dependencies.push({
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
	const digest = createHash("sha256")
		.update(JSON.stringify([source, dependencies.map(({ path, source }) => [path, source])]))
		.digest("hex")
	return { digest, lines, dependencies }
}

type InspectionGuidanceInput = VerifiedInspectionFinding | RecheckableInspectionFinding
type Judgment = { failure?: string; confirmed: boolean | null; guidance: string; digest: string; dollars: number }
const outputSchema = z.object({ confirmed: z.boolean(), guidance: z.string().max(12000) })

// Prepare identical evidence for reuse, recheck and guidance generation.
export function currentGuidanceEvidence(
	snapshotFiles: Map<string, string>,
	inspectionGuidanceInput: InspectionGuidanceInput,
): ReturnType<typeof guidanceEvidence> & { quality?: unknown } {
	const { lines, digest: primaryDigest, dependencies } = guidanceEvidence(snapshotFiles, inspectionGuidanceInput)
	// Bind prepared advice to every cited site and applicable policy, including unchanged callers.
	const qualityEvidence = inspectionGuidanceInput.qualityEvidence
	const allCitedSites = qualityEvidence?.sites.map(({ path, line }) => ({
		path,
		line,
		source: snapshotFiles
			.get(path)
			?.split("\n")
			.slice(Math.max(0, line - 4), line + 3)
			.join("\n")
			.slice(0, 1200),
	}))
	const applicableRulebookEntries = qualityEvidence
		? readInspectionRulebook(snapshotFiles).filter(
				(rulebookEntry) =>
					!rulebookEntry.scope || allCitedSites?.some((site) => site.path.startsWith(`${rulebookEntry.scope}/`)),
			)
		: undefined
	const qualityGuidanceEvidence = qualityEvidence
		? { ...qualityEvidence, sites: allCitedSites, rules: applicableRulebookEntries?.slice(0, 12) }
		: undefined
	const digest = qualityGuidanceEvidence
		? createHash("sha256")
				.update(
					JSON.stringify([
						primaryDigest,
						qualityGuidanceEvidence,
						applicableRulebookEntries?.map((rulebookEntry) => rulebookEntry.digest),
						inspectionGuidanceInput.mechanism,
					]),
				)
				.digest("hex")
		: primaryDigest
	return { lines, digest, dependencies, quality: qualityGuidanceEvidence }
}

// A retained digest belongs to this owner's stored inspectionGuidanceInput. Never cache by source hash across repositories.
async function judge(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	inspectionGuidanceInput: InspectionGuidanceInput,
	priorInspectionGuidanceInput?: InspectionGuidanceInput,
): Promise<Judgment> {
	const { snapshotFiles, signal, inspectionKind, litellmApiKey } = options
	const {
		lines,
		digest,
		dependencies,
		quality: qualityGuidanceEvidence,
	} = currentGuidanceEvidence(snapshotFiles, inspectionGuidanceInput)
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
	const { template } = await fetchPromptTemplate(
		inspectionKind === "quality" ? "prepare-quality-guidance" : "prepare-inspection-guidance",
	)
	const prompt = writePrompt(template, {
		evidence: JSON.stringify({
			filePath,
			symbolName,
			mechanism,
			findingType,
			lines,
			dependencies,
			quality: qualityGuidanceEvidence,
		}),
	})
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
	return {
		failure: call.outputIssues.map((issue) => issue.path.join(".")).join(",") || call.stopReason || "missing output",
		confirmed: call.output?.confirmed ?? null,
		guidance: call.output?.guidance.trim() ?? "",
		digest,
		dollars: call.dollars,
	}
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

function canPrepare(checkpoint: InspectionCheckpoint): boolean {
	const available = checkpoint.architecture?.sharedLimitDollars ?? 0
	return (
		(checkpoint.guidanceDollars ?? 0) +
			(checkpoint.architecture?.dollars ?? 0) +
			(checkpoint.rechecks?.spentDollars ?? 0) <
		available
	)
}

async function refreshRecheck(
	options: RecheckInspectionFindingsOptions,
	checkpoint: InspectionCheckpoint,
	finding: RecheckableInspectionFinding,
	result: InspectionRecheckResult,
): Promise<void> {
	if (result.mechanismStatus !== "present" || result.isCut || result.evidenceDigest) {
		return
	}
	const judgment = await judge(options, checkpoint, finding)
	if (judgment.confirmed && judgment.guidance) {
		result.fixGuidance = judgment.guidance
		result.evidenceDigest = judgment.digest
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
	const reports = matchStoredInspectionFindings({ storedFindings, reports: checkpoint.pass.findings })
	const stored = new Map(storedFindings.map((row) => [row.fingerprint, row]))
	checkpoint.pass.findings = reports
	for (const report of reports) {
		options.signal?.throwIfAborted()
		if (report.evidenceDigest) {
			continue
		}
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
