// chooses the leads that an Inspection asks again. a small one asks a lead again only if its judge would be shown
// something else than last time
import { setImmediate as waitForOtherJobs } from "node:timers/promises"
import { performanceControlSubjects } from "@carlnotes/contracts/inspections"
import { listControlPaths } from "./inspectionControlFiles"
import { evidenceDigest } from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { groupLeadsByFile, type InspectionLeadDecision, type LeadDecisions, type LocatedLead } from "./inspectionLeads"
import { type LinkedFilesJudgment, permittedLeadFiles, toChangedFileHashes } from "./inspectionLeadWindow"
import type { InspectionRepositoryMap } from "./inspectionRepositoryMap"
import { hasChangedFile, hasUnreadLines } from "./leadDecisionHashes"
import { createToolCallDigest, type ToToolCallDigest } from "./leadSessionToolCalls"
import { createSnapshotReadTools } from "./snapshotReadTools"

type SelectDueLeadsOptions = Omit<LinkedFilesJudgment, "group"> & {
	leads: LocatedLead[]
	readMode: InspectionFinderOptions["readMode"]
	// the files whose every lead is due: the changed ones and the ones right beside them
	changedPaths: string[]
	// the verdicts of the last read
	earlierDecisions: LeadDecisions
	repositoryMap: InspectionRepositoryMap
}

/**
 * Returns the leads that need a new verdict, the earlier verdict of every other lead, and the tool sessions that the
 * due leads need beyond the usual share.
 */
export async function selectDueLeads(selectOptions: SelectDueLeadsOptions): Promise<{
	dueLeads: LocatedLead[]
	carriedDecisions: LeadDecisions
	extraLeadSessions: number
}> {
	const { leads, readMode, earlierDecisions, files, options } = selectOptions
	if (readMode !== "incremental") {
		return { dueLeads: leads, carriedDecisions: {}, extraLeadSessions: 0 }
	}

	// compare each verdict with the files of this read
	const changedPaths = new Set(selectOptions.changedPaths)
	const fileHashes = new Map([...files].map(([path, file]) => [path, file.hash]))
	const isDecisionCurrent = createDecisionCheck(options.modelFiles, fileHashes)

	// carry the verdicts whose file, neighbors and evidence have not changed
	const carriedDecisions: LeadDecisions = {}
	for (const lead of leads) {
		const earlierDecision = earlierDecisions[lead.id]
		if (earlierDecision && !changedPaths.has(lead.path) && isDecisionCurrent(earlierDecision)) {
			carriedDecisions[lead.id] = earlierDecision
		}
	}

	// leave out the verdicts whose judge would now be shown a file that it has not read
	const evidenceOptions = { ...selectOptions, changedPaths, carriedDecisions, visibleFilesBySubjects: new Map() }
	for (const lead of listLeadsWithNewEvidence(evidenceOptions)) {
		delete carriedDecisions[lead.id]
	}

	// leave out the verdicts whose judge would now find something else with its own tool calls
	for (const lead of await listLeadsWithNewToolResults(evidenceOptions)) {
		delete carriedDecisions[lead.id]
	}

	// expect a session for each due lead that needed one last time
	const dueLeads = leads.filter((lead) => !carriedDecisions[lead.id])
	return { dueLeads, carriedDecisions, extraLeadSessions: countExtraLeadSessions(dueLeads, earlierDecisions) }
}

/**
 * Checks whether an earlier verdict still holds: none of its files has changed, and the app's own lookups for it find
 * the same lines.
 */
export function canCarryDecision(
	decision: InspectionLeadDecision,
	files: Map<string, string>,
	hashes: Map<string, string>,
): boolean {
	return createDecisionCheck(files, hashes)(decision)
}

function createDecisionCheck(
	files: Map<string, string>,
	hashes: Map<string, string>,
): (decision: InspectionLeadDecision) => boolean {
	// run each different search once, because the leads of one request share theirs
	const tools = createSnapshotReadTools(files)
	const resultDigests = new Map<string, string>()
	const toResultDigest = (name: string, input: unknown): string =>
		resultDigests.getOrInsertComputed(JSON.stringify([name, input]), () =>
			evidenceDigest(tools.find((tool) => tool.definition.name === name)?.run(input)),
		)

	const currentSearchScope = evidenceDigest([...hashes])
	return ({ outcome, evidence }) => {
		// ask again without a verdict or without the files that it depends on
		if (outcome === "unresolved" || !Object.keys(evidence.hashes).length) {
			return false
		}
		// a judge that searched the repository itself depends on every file, unless its tool calls are listed
		if (!evidence.sessionToolCalls && evidence.searchScope && evidence.searchScope !== currentSearchScope) {
			return false
		}
		// compare its files and repeat its searches
		return (
			!hasChangedFile({ decisionFileHashes: evidence.hashes, fileTexts: files, fileHashes: hashes }) &&
			evidence.queries.every(({ name, input, digest }) => toResultDigest(name, input) === digest)
		)
	}
}

type ListLeadsWithNewEvidenceOptions = Omit<SelectDueLeadsOptions, "changedPaths"> & {
	changedPaths: ReadonlySet<string>
	carriedDecisions: LeadDecisions
	// the files that a request may show, by the subjects of its leads
	visibleFilesBySubjects: Map<string, Map<string, string>>
}

// Find what an earlier verdict doesn't depend on: a new limit, a file that now sets one, more lines of a guide or of a
// file that was only named, and a file that a change beside it brought into the scope of the lead.
function listLeadsWithNewEvidence(evidenceOptions: ListLeadsWithNewEvidenceOptions): LocatedLead[] {
	// ask about each file as before, with all of its leads in one request
	const { leads, earlierDecisions, files, options } = evidenceOptions
	const fileLeads = groupLeadsByFile(leads, earlierDecisions).flatMap((group) =>
		listLeadsWithUnreadLines({ ...evidenceOptions, group }),
	)

	// ask about each limit alone too, because a lead of another subject can hide the control files from the request
	const limitLeads = performanceControlSubjects.flatMap((subject) => {
		const controlPaths = listControlPaths(subject, { files, fileTexts: options.modelFiles })
		const changedControlPaths = controlPaths.intersection(evidenceOptions.changedPaths)
		const subjectLeads = changedControlPaths.size ? leads.filter((lead) => lead.subject === subject) : []
		return subjectLeads.flatMap((lead) =>
			listLeadsWithUnreadLines({ ...evidenceOptions, group: [lead], changedPaths: changedControlPaths }),
		)
	})
	return [...fileLeads, ...limitLeads]
}

// count the due leads that needed a tool session last time, beyond the share that is usual for all leads
function countExtraLeadSessions(dueLeads: LocatedLead[], earlierDecisions: LeadDecisions): number {
	const countLeadSessions = (decisions: InspectionLeadDecision[]): number =>
		decisions.filter(({ evidence }) => evidence.sessionToolCalls ?? evidence.searchScope).length
	const allDecisions = Object.values(earlierDecisions)
	const usualSessionShare = countLeadSessions(allDecisions) / Math.max(1, allDecisions.length)

	// leave out the leads without an earlier verdict, which need the usual share
	const dueDecisions = dueLeads.flatMap((lead) => earlierDecisions[lead.id] ?? [])
	return Math.max(0, countLeadSessions(dueDecisions) - dueDecisions.length * usualSessionShare)
}

// list the leads whose session would now show its judge something else. make the tool calls of each session again
async function listLeadsWithNewToolResults({
	leads,
	carriedDecisions,
	repositoryMap,
	options,
}: ListLeadsWithNewEvidenceOptions): Promise<LocatedLead[]> {
	// let the leads of a subject share their tools and results, because they may see the same files
	const digestFunctionsBySubject = new Map<string, ToToolCallDigest>()
	const toDigestFunction = (lead: LocatedLead): ToToolCallDigest =>
		digestFunctionsBySubject.getOrInsertComputed(lead.subject, () =>
			createToolCallDigest({ visibleFiles: permittedLeadFiles({ group: [lead], options }), repositoryMap }),
		)

	const leadsWithNewToolResults: LocatedLead[] = []
	for (const lead of leads) {
		const sessionToolCalls = carriedDecisions[lead.id]?.evidence.sessionToolCalls ?? []
		for (const { digest, ...toolCall } of sessionToolCalls) {
			// let other jobs run first, because a search is slow
			await waitForOtherJobs()

			// stop at the first call that shows something else
			if (toDigestFunction(lead)(toolCall) !== digest) {
				leadsWithNewToolResults.push(lead)
				break
			}
		}
	}
	return leadsWithNewToolResults
}

// list the leads of one request that would now show a changed file, or more of it than their verdicts depend on
function listLeadsWithUnreadLines({
	group,
	changedPaths,
	carriedDecisions,
	visibleFilesBySubjects,
	files,
	options,
}: ListLeadsWithNewEvidenceOptions & { group: LocatedLead[] }): LocatedLead[] {
	const carriedLeads = group.filter((lead) => carriedDecisions[lead.id])
	if (!carriedLeads.length) {
		return []
	}

	// list the changed files that the first request would show or name
	const judgment = { group, files, options }
	const subjects = [...new Set(group.map((lead) => lead.subject))].join()
	const visibleFiles = visibleFilesBySubjects.getOrInsertComputed(subjects, () => permittedLeadFiles(judgment))
	const changedFileHashes = Object.entries(toChangedFileHashes(judgment, visibleFiles, changedPaths))

	// compare their lines with the ones that each verdict names
	return carriedLeads.filter((lead) =>
		changedFileHashes.some(([filePath, linkedFileHash]) =>
			hasUnreadLines({
				linkedFileHash,
				decisionFileHash: carriedDecisions[lead.id]?.evidence.hashes[filePath],
				fileText: options.modelFiles.get(filePath) ?? "",
			}),
		),
	)
}
