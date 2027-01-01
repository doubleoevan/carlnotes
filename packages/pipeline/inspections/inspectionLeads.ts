import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	FINDING_TYPE_SUBJECTS,
	INSPECTION_KINDS,
	type InspectionFindingType,
	type InspectionSubject,
} from "@carlnotes/contracts/inspectionKinds"
import type { InspectionFindingPassCheckpoint } from "./inspectionCheckpoint"
import { enclosingSymbol, evidenceDigest, type InspectionFileNote, type InspectionLead } from "./inspectionFileNotes"
import { distinctCitedSites } from "./inspectionFindingReports"
import { readSnapshotEvidence } from "./inspectionGuidanceEvidence"
import type { InspectionRepositoryMap, InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import type { InspectionFindingCandidate } from "./inspectionStaticChecks"
import { toInspectionScopePaths } from "./inspectionSubjectContinuation"
import { hasChangedFile } from "./leadDecisionHashes"
import { linkSourceComments, registeredHandler } from "./linkedInspectionLeads"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import { createSnapshotReadTools } from "./snapshotReadTools"
import { isFileFindingType } from "./verifyQualityInspectionFinding"
import { unreportedWorkerDispatches } from "./workerDispatchRechecks"

export type LocatedLead = InspectionLead & {
	path: string
	id: string
	priority: number
	context?: string[]
	peers?: Line[]
	// the rule that goes with this lead's requests if the shared instructions leave its type out
	pageFindingRule?: string
}
type Line = { path: string; line: number }
export type AnalysisEvidence = {
	searchScope?: string
	// the content hash of each file that the judgment read, by path. a guide that was shown in part has the hash of its
	// first lines
	hashes: Record<string, string>
	// the number of its file list in storage, where the hashes are empty
	fileListNumber?: number
	queries: { name: string; input: unknown; digest: string }[]
	seen: Line[]
}
export type InspectionLeadDecision = {
	outcome: "accepted" | "rejected" | "unresolved"
	reason?: string
	lines?: Line[]
	evidence: AnalysisEvidence
	// Whether the tool session of an unresolved lead ended without a verdict. The pass then leaves the lead open.
	isLeadSessionEnded?: boolean
}
export type LeadDecisions = Record<string, InspectionLeadDecision>
type FindingCandidates = ReadonlyMap<InspectionSubject, readonly InspectionFindingCandidate[]>
type LeadOptions = {
	kind: InspectionKind
	notes: Map<string, InspectionFileNote>
	files: Map<string, InspectionRepositoryMapFile>
	digests: Map<string, string>
	candidates?: FindingCandidates
	policy: string
	pass: InspectionFindingPassCheckpoint
	snapshotFiles: Map<string, string>
	stored: RecheckableInspectionFinding[]
	// the types that the shared instructions explain, and the rule for a lead of any other type
	explainedFindingTypes?: readonly InspectionFindingType[]
	pageFindingRule?: string
}

/** Use the same authorized map in discovery scoring and production. */
export function scopeLeads(
	kind: InspectionKind,
	pass: InspectionFindingPassCheckpoint,
	snapshotFiles: Map<string, string>,
	repositoryMap: InspectionRepositoryMap,
	candidates?: FindingCandidates,
): Map<InspectionSubject, string[]> {
	const scopes = new Map<InspectionSubject, string[]>()
	for (const subject of INSPECTION_KINDS[kind].subjects) {
		scopes.set(
			subject,
			toInspectionScopePaths({
				snapshotFiles,
				repositoryMap: repositoryMap,
				inspectionSubject: subject,
				candidates: candidates?.get(subject) ?? null,
			}),
		)
	}
	pass.scopePathsBySubject = Object.fromEntries(scopes)
	return scopes
}

// Promote only checks whose verdict needs another file.
const related: Partial<Record<InspectionFindingCandidate["checkName"], InspectionFindingType>> = {
	noStaticCallers: "deadCode",
	unusedExport: "deadCode",
	declaredDependency: "unusedDependency",
	possibleImportCycle: "importCycle",
	moduleBoundary: "crossedModuleBoundary",
	matchingTokenSequence: "duplicateLogic",
	matchingFunctions: "duplicateLogic",
	siblingFailures: "inconsistentOperation",
	writtenRule: "brokenWrittenRule",
	missingModuleGuide: "missingModuleAgentGuidance",
	loopQuery: "nPlusOneQuery",
	blockingRequest: "synchronousIoOnHotPath",
	unboundedRead: "unboundedQuery",
}

/** Combine reader evidence, linked candidates and eligible worker checks without double judging a site. */
export async function collectLeads(options: LeadOptions): Promise<LocatedLead[]> {
	const { kind, notes, files, digests, policy, pass, stored } = options
	const sites = new Map<string, LocatedLead>()
	const firstAtSite = new Map<string, string>()
	const readerLeads = new Set([...notes.values()].flatMap((note) => note.leads))
	// Scope and deduplicate a site before assigning priority.
	function addLead(
		path: string,
		lead: InspectionLead,
		priority: number,
		context: string[] = [],
		peers: Line[] = [],
	): void {
		if (lead.kind !== kind || !pass.scopePathsBySubject?.[lead.subject]?.includes(path)) {
			return
		}
		// preserve the original registration as evidence for an existing handler observation
		const isReaderLead = readerLeads.has(lead)
		const handler = registeredHandler(lead, files.get(path), options.snapshotFiles)
		if (handler) {
			peers = [...peers, { path, line: lead.line }]
			lead = handler
		}

		// Combine a scanner match with its site without collapsing independent reader reasons.
		const location = evidenceDigest([policy, digests.get(path), path, lead.line, lead.findingType, lead.symbol])
		const id = isReaderLead ? evidenceDigest([location, lead.reason]) : (firstAtSite.get(location) ?? location)
		firstAtSite.getOrInsertComputed(location, () => id)
		const prior = sites.get(id)
		// Keep the reader's local reason when a linked candidate reaches that location.
		sites.set(id, {
			...(prior ?? lead),
			strength: prior?.strength === "strong" ? "strong" : lead.strength,
			id,
			path,
			priority: Math.min(prior?.priority ?? Infinity, priority),
			context: [...new Set([...(prior?.context ?? []), ...context])],
			peers: distinctCitedSites([...(prior?.peers ?? []), ...peers]),
		})
	}
	for (const [path, note] of notes) {
		for (const lead of note.leads) {
			addLead(path, lead, Number.MAX_SAFE_INTEGER)
		}
	}
	// Add cross-file evidence only at judgment time. None of it enters the note key.
	function link(site: Line, findingType: InspectionFindingType, reason: string, peers: Line[], rank = 0): void {
		const file = files.get(site.path)
		if (!file) {
			return
		}
		const subject = FINDING_TYPE_SUBJECTS[findingType]
		const visible = peers.filter((peer) => pass.scopePathsBySubject?.[subject]?.includes(peer.path))
		// Never make the existence of a restricted peer part of a prompt.
		if (peers.length && !visible.length) {
			return
		}
		addLead(
			site.path,
			{
				kind,
				findingType,
				subject,
				line: site.line,
				symbol: isFileFindingType(findingType) ? "<module>" : enclosingSymbol(file, site.line),
				reason,
				strength: "weak",
			},
			rank,
			visible.map((row) => row.path),
			visible,
		)
	}

	// include peer observations only for their selected kind
	if (kind === "quality") {
		linkSourceComments(options.snapshotFiles, notes, link)
	}
	// Resolve the monitored locations once for every registration.
	const workers = options.candidates?.get("capacityAndDeploys") ?? []
	const monitors = workers.flatMap((candidate) => ("controlSites" in candidate ? (candidate.controlSites ?? []) : []))
	// Use linked context and candidate order only during analysis.
	for (const rows of options.candidates?.values() ?? []) {
		rows.forEach((candidate, rank) => {
			addLinkedLeads(candidate, rank, options, monitors, addLead, link)
		})
	}
	// Keep the existing structured dispatch test, even if discovery missed the function.
	if (kind === "performance") {
		const snapshot = await readSnapshotEvidence({ snapshotFiles: options.snapshotFiles, inspectionKind: kind })
		// Rebuild the same plan after a saved report. Durable decisions skip work already accepted.
		const initial = { pass: { ...pass, findings: [] }, architecture: null, rechecks: null }
		for (const dispatch of unreportedWorkerDispatches(initial, snapshot, stored, true)) {
			const { filePath, symbolName, focusLine } = dispatch
			addLead(
				filePath,
				{
					kind,
					symbol: symbolName,
					subject: "capacityAndDeploys",
					findingType: "sharedWorkerPool",
					line: focusLine,
					strength: "strong",
					reason: "Check isolation of the registered dispatch.",
				},
				0,
			)
		}
	}
	return [...sites.values()].map((lead) => {
		// Add the page rule to the id of each lead that brings it, so that a new rule judges only those leads again.
		const pageFindingRule = options.explainedFindingTypes?.includes(lead.findingType)
			? undefined
			: options.pageFindingRule
		return {
			...lead,
			pageFindingRule,
			id: evidenceDigest([
				lead.id,
				lead.context,
				lead.peers,
				lead.reason,
				files.get(lead.path)?.callers,
				files.get(lead.path)?.calls,
				...(pageFindingRule ? [pageFindingRule] : []),
			]),
		}
	})
}

type AddLead = (path: string, lead: InspectionLead, rank: number, context?: string[], peers?: Line[]) => void
type Link = (site: Line, type: InspectionFindingType, reason: string, peers: Line[], rank?: number) => void
// Retain exact peer positions from the scanner.
function candidateSites(candidate: InspectionFindingCandidate): Line[] | undefined {
	if ("querySites" in candidate && candidate.querySites?.length) {
		return candidate.querySites
	}
	// Fall back to the direct query or its matching declaration.
	return "queryPath" in candidate && candidate.queryPath
		? [{ path: candidate.queryPath, line: candidate.queryLine ?? 1 }]
		: "matchingFilePath" in candidate && candidate.matchingFilePath
			? [{ path: candidate.matchingFilePath, line: candidate.matchingStartLine ?? 1 }]
			: undefined
}
function candidateSymbol(
	candidate: InspectionFindingCandidate,
	file: InspectionRepositoryMapFile,
	type: InspectionFindingType,
): string {
	const parent = candidate.subject === "frontendRenderingAndBundle" && candidate.checkName === "loopQuery"
	return parent || isFileFindingType(type) ? "<module>" : enclosingSymbol(file, candidate.line)
}
// Keep the registration and its uniquely bound handler together for the permission check.
function linkHandler(candidate: InspectionFindingCandidate, rank: number, link: Link): void {
	if (candidate.checkName !== "routeHandler") {
		return
	}
	const route = Number(candidate.checkObservation?.match(/(\d+)$/)?.[1])
	const peers = route ? [{ path: candidate.path, line: route }] : []
	link(candidate, "missingAuthorization", "Check permissions on the registered handler", peers, rank)
}

function addLinkedLeads(
	candidate: InspectionFindingCandidate,
	rank: number,
	options: LeadOptions,
	monitors: Line[],
	addLead: AddLead,
	link: Link,
): void {
	const { kind, files, notes } = options
	const { path, line, checkName } = candidate
	const file = files.get(path)
	const type = related[checkName]
	if (!file) {
		return
	}
	// Share the resolved route only with the analyzer.
	const context = linkedPaths(candidate)
	// Recover rank for local matches without converting every hint to a lead.
	for (const local of notes.get(path)?.leads ?? []) {
		if (local.line === line && local.subject === candidate.subject) {
			addLead(path, local, rank, context)
		}
	}
	// Keep the registration in view when judging its handler.
	linkHandler(candidate, rank, link)
	// Compare registrations with the observed capacity controls independently of dispatch isolation.
	if (kind === "performance" && checkName === "workerQueue") {
		link(candidate, "unwatchedQueue", "worker registration", monitors, rank)
	}
	// A spend limit alone cannot bound the duration or turn count of a model request.
	if (kind === "performance" && checkName === "modelCall") {
		link(
			candidate,
			"modelCallWithoutDeadline",
			"model call and cancellation controls",
			context.map((path) => ({ path, line: 1 })),
			rank,
		)
	}
	// Keep linked checks that rely on another file.
	if (!type || !(kind === "quality" || context.length || checkName === "blockingRequest")) {
		return
	}
	addLead(
		path,
		{
			kind,
			findingType: type,
			subject: FINDING_TYPE_SUBJECTS[type],
			symbol: candidateSymbol(candidate, file, type),
			line,
			strength: "weak",
			reason: candidate.checkName === "missingModuleGuide" ? (candidate.checkObservation ?? checkName) : checkName,
		},
		rank,
		context,
		candidateSites(candidate),
	)
}

/** Re-run negative searches and listings and check every consulted path, even outside the neighbor graph. */
export function canCarryDecision(
	decision: InspectionLeadDecision,
	files: Map<string, string>,
	hashes: Map<string, string>,
): boolean {
	if (decision.outcome === "unresolved" || !Object.keys(decision.evidence.hashes).length) {
		return false
	}
	// Invalidate broad tool searches on changed, added or removed evidence.
	if (decision.evidence.searchScope && decision.evidence.searchScope !== evidenceDigest([...hashes])) {
		return false
	}
	// Recheck the content of every consulted file.
	if (hasChangedFile({ decisionFileHashes: decision.evidence.hashes, fileTexts: files, fileHashes: hashes })) {
		return false
	}
	const tools = createSnapshotReadTools(files)
	return decision.evidence.queries.every(
		(query) =>
			evidenceDigest(tools.find((tool) => tool.definition.name === query.name)?.run(query.input)) === query.digest,
	)
}

/** Group a function's leads before ranking. An attempted gap gets the first opportunity next time. */
export function groupLeads(leads: LocatedLead[], prior: LeadDecisions): LocatedLead[][] {
	function reviewPriority(lead: LocatedLead): number {
		return prior[lead.id]?.outcome === "unresolved" ? 0 : lead.strength === "strong" ? 1 : 2
	}
	// Rank whole groups by their most urgent lead.
	const sorted = leads.toSorted(
		(firstLead, secondLead) =>
			reviewPriority(firstLead) - reviewPriority(secondLead) ||
			firstLead.priority - secondLead.priority ||
			firstLead.path.localeCompare(secondLead.path) ||
			firstLead.line - secondLead.line ||
			firstLead.id.localeCompare(secondLead.id),
	)
	return [...Map.groupBy(sorted, (lead) => JSON.stringify([lead.path, lead.symbol])).values()]
}

/** Pack whole functions in priority order. Keep dense files within the response budget. */
export function groupLeadsByFile(leads: LocatedLead[], prior: LeadDecisions): LocatedLead[][] {
	const fileBatches: LocatedLead[][] = []
	for (const functionGroups of Map.groupBy(groupLeads(leads, prior), (group) => group[0]?.path).values()) {
		let batch: LocatedLead[] = []
		// Start the next request at a function boundary.
		for (const group of functionGroups) {
			if (batch.length && batch.length + group.length > 16) {
				fileBatches.push(batch)
				batch = []
			}
			// Preserve every weak lead and distinct function on the same ordered pass.
			batch.push(...group)
		}
		if (batch.length) {
			fileBatches.push(batch)
		}
	}
	return fileBatches
}

/** Apply the inclusive five percent tolerance to attempted work alone. */
export function hasEnoughLeadDecisions(dueLeads: LocatedLead[], decisions: LeadDecisions): boolean {
	return (
		dueLeads.every((lead) => decisions[lead.id]) &&
		dueLeads.filter((lead) => decisions[lead.id]?.outcome === "unresolved").length * 20 <= dueLeads.length
	)
}

/** Count each known open issue once against the read alone before any extra check. */
export function measureStoredFindingRecall(
	stored: RecheckableInspectionFinding[],
	notes: Map<string, InspectionFileNote>,
	unchanged: Set<string>,
	kind: InspectionKind,
): { matchedOpenIssues: number; missedOpenIssues: number; unknownOpenIssues: number } {
	const counts = { matchedOpenIssues: 0, missedOpenIssues: 0, unknownOpenIssues: 0 }
	const seen = new Set<string>()
	for (const finding of stored) {
		if ((finding.status !== "open" && finding.status !== "reopened") || seen.has(finding.fingerprint)) {
			continue
		}
		// Exclude edits from the unchanged issue denominator.
		seen.add(finding.fingerprint)
		const note = notes.get(finding.filePath)
		if (!unchanged.has(finding.filePath)) {
			continue
		}
		// Preserve missed fingerprints for the independent recheck.
		if (!note) {
			counts.unknownOpenIssues++
		} else if (
			note.leads.some(
				(lead) =>
					lead.kind === kind &&
					lead.findingType === finding.findingType &&
					(lead.symbol === finding.symbolName || (lead.line >= finding.startLine && lead.line <= finding.endLine)),
			)
		) {
			counts.matchedOpenIssues++
		} else {
			// Count an uncovered place without closing the stored issue.
			counts.missedOpenIssues++
		}
	}
	return counts
}

function linkedPaths(candidate: InspectionFindingCandidate): string[] {
	const { path } = candidate
	// Pass only paths linked to the current candidate.
	const context =
		"entry" in candidate
			? [candidate.entry, candidate.queryPath].filter((name): name is string => !!name && name !== path)
			: "matchingFilePath" in candidate && candidate.matchingFilePath
				? [candidate.matchingFilePath]
				: []
	return context
}
