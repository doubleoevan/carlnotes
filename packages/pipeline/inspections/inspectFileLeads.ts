import { fileReadEstimate, MICROS_PER_CENT } from "@carlnotes/contracts/inspectionEstimates"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspectionKinds"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { findingDecisionModel, withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { currentInspectionModel } from "@carlnotes/models/inspectionModelCalls"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { loadPromptFragment } from "@carlnotes/models/prompts/fragment"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { inspectionScriptModel } from "@carlnotes/server/inspectionSettings"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import { COMPONENT_PATH_PATTERN, listSnapshotFindingTypes } from "./componentFiles"
import { discoverInspectionFiles } from "./discoverInspectionFiles"
import { findMissingFiles } from "./findMissingFiles"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { evidenceDigest } from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { prepareInspectionFindingCandidates } from "./inspectionFinderScope"
import { inspectionVerdictRules } from "./inspectionFindingPrompts"
import { toFindingReportSchema } from "./inspectionFindingReports"
import {
	canCarryDecision,
	collectLeads,
	hasEnoughLeadDecisions,
	type LeadDecisions,
	type LocatedLead,
	measureStoredFindingRecall,
	scopeLeads,
} from "./inspectionLeads"
import { closeFindingPass } from "./inspectionPassEnding"
import { toInspectionFindingPassWithLimits } from "./inspectionSubjectProgress"
import { initializeSubjectUsage } from "./inspectionSubjectUsage"
import { judgeFiles } from "./judgeInspectionFiles"
import { findPackageChangeFindings } from "./packageChangeFinder"
import { loadRecheckableInspectionFindings } from "./recheckInspectionFindings"
import { loadServerPlaceholderExplanation } from "./serverPlaceholderPrompt"
import { toJsonSchema } from "./snapshotReadTools"

/** Run masked discovery before prioritizing only the due judgments for this kind. */
export async function inspectFileLeads(options: InspectionFinderOptions): Promise<InspectionFindingPassCheckpoint> {
	options.pass = toInspectionFindingPassWithLimits(options.pass)
	// Preserve verified reports when the reservation itself closes the pass.
	try {
		return await runLeadPass(options)
	} catch (error) {
		const closed = closedInspectionPass(error)
		if (!closed) {
			throw error
		}
		await closeFindingPass(
			options.pass,
			INSPECTION_KINDS[options.inspectionKind].subjects,
			options.savePass,
			closed.reason,
		)
		return options.pass
	}
}

async function runLeadPass(options: InspectionFinderOptions): Promise<InspectionFindingPassCheckpoint> {
	const { inspectionKind: kind, pass, sourceRead, snapshotFiles, prior } = options
	const { notes, digests, writes } = await discoverInspectionFiles(options)
	// Preserve notes for the review without modifying discovery hints.
	notes.forEach((note, path) => {
		options.skillNotes?.set(path, note)
	})
	const files = new Map(sourceRead.map.files.map((file) => [file.path, file]))
	const hashes = new Map(sourceRead.map.files.map((file) => [file.path, file.hash]))
	const stored = options.pinned ? await loadRecheckableInspectionFindings(options.pinned.topicId, kind) : []
	const unchanged = new Set(
		[...hashes].filter(([path, hash]) => prior?.hashes.get(path) === hash).map(([path]) => path),
	)
	Object.assign(pass.usage, measureStoredFindingRecall(stored, notes, unchanged, kind))
	// Keep independent package and registry checks even on a zero-lead read.
	if (kind === "upgrades") {
		const context = [...notes].flatMap(([path, note]) =>
			note.facts.filter((fact) => fact.packages.length).map((fact) => JSON.stringify([path, fact.packages])),
		)
		// Give the ordinary package finder only settled failures. A Stop leaves unstarted work due.
		const missingNotes = [...digests].flatMap(([path, digest]) =>
			!notes.has(path) && Object.values(pass.fileFailures?.[digest] ?? {}).some((attempts) => attempts >= 2)
				? [path]
				: [],
		)
		return withFindingDecision(kind, "analysis", () =>
			findPackageChangeFindings({ ...options, missingNotes, fieldNotes: [...context, ...(options.fieldNotes ?? [])] }),
		)
	}
	// Intersect actor permissions with the applicable subject scopes.
	const candidates = await prepareInspectionFindingCandidates(options, pass, true)
	const authorized = scopeLeads(kind, pass, snapshotFiles, sourceRead.map, candidates)
	// Limit only the offline sample's obligations. Keep the full subject map for evidence.
	const pair = options.pinned ? undefined : options.fixturePair
	const sample = pair?.samplePaths
	const targets = sample ?? new Set(snapshotFiles.keys())
	const scopes = sample
		? new Map([...authorized].map(([key, paths]) => [key, paths.filter((path) => sample.has(path))] as const))
		: authorized
	initializeSubjectUsage(pass, snapshotFiles, scopes, candidates)
	// Decide freshness separately from discovery identity.
	const { template } = await fetchPromptTemplate("analyze-inspection-leads")
	const explanation = await loadServerPlaceholderExplanation(options.modelFiles.values())
	const hasComponents = files.keys().some((path) => COMPONENT_PATH_PATTERN.test(path))
	const hasSwift = files.keys().some((path) => path.endsWith(".swift"))
	const system = [
		explanation,
		writePrompt(
			template,
			{},
			{
				...(await inspectionVerdictRules(kind, hasComponents, hasSwift)),
				reportSchema: JSON.stringify(toJsonSchema(toFindingReportSchema(kind))),
			},
		),
	]
		.filter(Boolean)
		.join("\n\n")
	// Include only the verdict rules that apply to this kind.
	const authenticationRule =
		kind === "security" ? await loadPromptFragment("inspection-authentication-evidence") : undefined
	const growthRule = await loadPromptFragment("inspection-collection-growth")
	const retryRule = await loadPromptFragment("inspection-incomplete-verdict")
	const sessionRule = await loadPromptFragment("inspection-lead-session")
	const policy = evidenceDigest([
		system,
		...(authenticationRule ? [authenticationRule] : []),
		growthRule,
		retryRule,
		sessionRule,
		findingDecisionModel(kind),
		pass.usage.fileRoute,
	])
	const available = await collectLeads({
		kind,
		files,
		notes,
		digests,
		candidates,
		policy,
		pass,
		snapshotFiles,
		stored,
		// Send the page rule with a lead whose type the shared instructions leave out, as in a React project.
		explainedFindingTypes: listSnapshotFindingTypes(kind, hasComponents, hasSwift),
		pageFindingRule: await loadPromptFragment("inspection-page-findings"),
	})
	const leads = available.filter((lead) => targets.has(lead.path))
	const priorDecisions = prior?.leadDecisions ?? pair?.decisions ?? {}
	pass.leadDecisions ??= {}
	const decisions = pass.leadDecisions
	// Reuse only judgments whose consulted evidence still matches.
	const changedPaths = new Set(options.selectedPaths)
	const dueLeads = leads.filter((lead) => {
		const previous = priorDecisions[lead.id]
		// Invalidate changed inputs, neighbors and dependencies.
		if (
			!previous ||
			options.readMode !== "incremental" ||
			changedPaths.has(lead.path) ||
			writes.has(digests.get(lead.path) ?? "") ||
			!canCarryDecision(previous, options.modelFiles, hashes)
		) {
			// Require a fresh judgment for any invalidated input.
			return true
		}
		// Carry both verified and rejected outcomes.
		decisions[lead.id] = previous
		return false
	})
	// Keep durable results and service unresolved work before any fresh weak lead.
	pass.usage.dueLeads = dueLeads.length
	// Calibrate future estimates from every due mechanism on a newly read file.
	pass.usage.writtenLeads = dueLeads.filter((lead) => writes.has(digests.get(lead.path) ?? "")).length
	const inspectionModel = currentInspectionModel(kind)
	pass.usage.revisedEstimateCents = fileReadEstimate({
		defaultInspectionModel: inspectionScriptModel(kind),
		inspectionKind: kind,
		inspectionModel,
		analyzer:
			inspectionCallContext.getStore()?.inspectionPayer === "customer" ? inspectionModel : findingDecisionModel(kind),
		missingBytes: 0,
		actualLeads: dueLeads.length,
		readCents: (pass.usage.discoveryMicros ?? 0) / MICROS_PER_CENT,
	}).estimateCents
	// Preserve grouped work across Stops and retries.
	pass.usage.strongLeads = dueLeads.filter((lead) => lead.strength === "strong").length
	pass.usage.weakLeads = dueLeads.length - pass.usage.strongLeads
	await judgeFiles(
		{ options, files, notes, system, decisions, retryRule, sessionRule, growthRule, authenticationRule },
		dueLeads,
		priorDecisions,
	)
	// Send missing files through the ordinary finder only after all settled read attempts.
	const missing = new Set([...targets].filter((path) => !notes.has(path)))
	if (missing.size && !(await shouldStopFindingPass(options))) {
		await findMissingFiles(options, missing, authorized)
	}
	const covered = new Set(pass.coveredPaths)
	// Separate unstarted work from attempted gaps.
	pass.usage.unresolvedLeads = dueLeads.filter((lead) => decisions[lead.id]?.outcome === "unresolved").length
	pass.usage.resolvedLeads = dueLeads.filter(
		(lead) => decisions[lead.id] && decisions[lead.id]?.outcome !== "unresolved",
	).length
	finishSubjects(pass, scopes, dueLeads, decisions, covered, pair)
	pass.ending ??= {
		status: pass.unfinishedSubjects?.length || covered.size !== targets.size ? "partial" : "finished",
		riskPlaces: pass.completedRisks ?? [],
	}
	await options.savePass(pass, 0)
	return pass
}

function finishSubjects(
	pass: InspectionFindingPassCheckpoint,
	scopes: Map<InspectionSubject, string[]>,
	dueLeads: LocatedLead[],
	decisions: LeadDecisions,
	covered: Set<string>,
	pair?: InspectionFinderOptions["fixturePair"],
): void {
	if (pair) {
		pair.decisions = decisions
		pair.due = dueLeads
	}
	// Keep a grade for tolerated, attempted gaps only.
	pass.unfinishedSubjects = []
	for (const [subject, paths] of scopes) {
		const stats = pass.usage.bySubject?.[subject]
		if (!stats) {
			continue
		}
		// Apply the tolerance separately to each subject.
		const finished =
			paths.every((path) => covered.has(path)) &&
			hasEnoughLeadDecisions(
				dueLeads.filter((lead) => lead.subject === subject),
				decisions,
			) &&
			!pass.isStaticAnalysisIncomplete
		// Publish coverage for each subject without multiplying discovery usage.
		pass.subjectReads ??= {}
		pass.subjectReads[subject] = paths.filter((path) => covered.has(path))
		stats.filesRead = paths.filter((path) => covered.has(path)).length
		stats.findings = pass.findings.filter((finding) => finding.subject === subject).length
		stats.coverage = !paths.length ? "noEvidence" : finished ? "read" : "incomplete"
		// Withhold only the subjects with actual coverage gaps.
		if (stats.coverage === "incomplete") {
			pass.unfinishedSubjects.push(subject)
		}
	}
}
