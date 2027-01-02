import { fileReadEstimate, MICROS_PER_CENT } from "@carlnotes/contracts/inspectionEstimates"
import { INSPECTION_KINDS, type InspectionSubject } from "@carlnotes/contracts/inspectionKinds"
import { closedInspectionPass } from "@carlnotes/db/inspectionDispatchLimits"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { findingDecisionModel, withFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import { currentInspectionModel } from "@carlnotes/models/inspectionModelCalls"
import { inspectionScriptModel } from "@carlnotes/server/inspectionSettings"
import { shouldStopFindingPass } from "./analyzeInspectionLeads"
import { discoverInspectionFiles, isFileGivenUp } from "./discoverInspectionFiles"
import { selectDueLeads } from "./dueInspectionLeads"
import { findMissingFiles } from "./findMissingFiles"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { prepareInspectionFindingCandidates } from "./inspectionFinderScope"
import {
	collectLeads,
	hasEnoughLeadDecisions,
	type LeadDecisions,
	type LocatedLead,
	measureStoredFindingRecall,
	scopeLeads,
} from "./inspectionLeads"
import { closeFindingPass } from "./inspectionPassEnding"
import { loadRecheckCandidates } from "./inspectionRecheckPages"
import { toInspectionFindingPassWithLimits } from "./inspectionSubjectProgress"
import { initializeSubjectUsage } from "./inspectionSubjectUsage"
import { judgeFiles } from "./judgeInspectionFiles"
import { loadLeadJudgmentInstructions } from "./leadJudgmentInstructions"
import { findPackageChangeFindings } from "./packageChangeFinder"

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
	const { notes, digests, writes, earlierModelPaths } = await discoverInspectionFiles(options)
	// Preserve notes for the review without modifying discovery hints.
	notes.forEach((note, path) => {
		options.skillNotes?.set(path, note)
	})
	const files = new Map(sourceRead.map.files.map((file) => [file.path, file]))
	const hashes = new Map(sourceRead.map.files.map((file) => [file.path, file.hash]))
	// Load identities only for recall and duplicate detection.
	const stored = options.pinned
		? await loadRecheckCandidates({ topicId: options.pinned.topicId, inspectionKind: kind, signal: options.signal })
		: []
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
			!notes.has(path) && isFileGivenUp(pass, digest) ? [path] : [],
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
	const { judgmentRules, leadIdentity } = await loadLeadJudgmentInstructions({
		inspectionKind: kind,
		files,
		modelFiles: options.modelFiles,
		decisionModel: findingDecisionModel(kind),
		fileRoute: pass.usage.fileRoute,
	})
	const available = await collectLeads({
		kind,
		files,
		notes,
		digests,
		candidates,
		pass,
		snapshotFiles,
		stored,
		...leadIdentity,
	})
	const leads = available.filter((lead) => targets.has(lead.path) && !earlierModelPaths.has(lead.path))
	const priorDecisions = prior?.leadDecisions ?? pair?.decisions ?? {}
	// Ask again only about changed evidence and about the files whose notes this read has written.
	const rewrittenPaths = [...digests].filter(([, digest]) => writes.has(digest)).map(([path]) => path)
	const { dueLeads, carriedDecisions, extraLeadSessions } = await selectDueLeads({
		leads,
		readMode: options.readMode,
		changedPaths: [...(options.selectedPaths ?? []), ...rewrittenPaths],
		earlierDecisions: priorDecisions,
		files,
		repositoryMap: sourceRead.map,
		options,
	})
	// Carry both verified and rejected outcomes.
	const decisions = mergeLeadDecisions({ carriedDecisions, earlierAttemptDecisions: pass.leadDecisions })
	pass.leadDecisions = decisions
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
		extraLeadSessions,
		readCents: (pass.usage.discoveryMicros ?? 0) / MICROS_PER_CENT,
	}).estimateCents
	// Preserve grouped work across Stops and retries.
	pass.usage.strongLeads = dueLeads.filter((lead) => lead.strength === "strong").length
	pass.usage.weakLeads = dueLeads.length - pass.usage.strongLeads
	await judgeFiles({ options, files, notes, decisions, ...judgmentRules }, dueLeads, priorDecisions)
	// Send missing files through the ordinary finder only after all settled read attempts.
	const missing = new Set([...targets].filter((path) => !notes.has(path) && !earlierModelPaths.has(path)))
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

type MergeLeadDecisionsOptions = { carriedDecisions: LeadDecisions; earlierAttemptDecisions?: LeadDecisions }

// Keep each verdict that an earlier attempt of this read has given.
function mergeLeadDecisions({ carriedDecisions, earlierAttemptDecisions }: MergeLeadDecisionsOptions): LeadDecisions {
	const decisions = { ...carriedDecisions, ...earlierAttemptDecisions }
	// Keep the last read's verdict on a lead that the attempt left open and that is no longer due.
	for (const [leadId, carriedDecision] of Object.entries(carriedDecisions)) {
		if (decisions[leadId]?.outcome === "unresolved") {
			decisions[leadId] = carriedDecision
		}
	}
	return decisions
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
