// Judges the files with due leads side by side. Each file works on its own copy of the pass, so two files never share a
// conversation, a decision or a total. Every response then joins the shared pass in its own receipt transaction.
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import { isPerformanceControlSubject } from "@carlnotes/contracts/inspectionKinds"
import { analyzeLeads } from "./analyzeInspectionLeads"
import type { InspectionFindingPassCheckpoint, OpenFileJudgment } from "./inspectionCheckpoint"
import { evidenceDigest } from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { groupLeadsByFile, type LeadDecisions, type LocatedLead } from "./inspectionLeads"
import { groupMatchingLeads } from "./inspectionLeadWindow"
import { emptyInspectionTurnUsage, usageCounters } from "./inspectionSubjectUsage"
import { type FileRequests, runFileRequests } from "./parallelFileRequests"
import { needsLeadSession, resolveOpenLeads } from "./resolveOpenLeads"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

type JudgeFilesInput = Omit<Parameters<typeof resolveOpenLeads>[0], "group"> & {
	retryRule: string
	growthRule: string
	authenticationRule?: string
}
type JudgedFile = {
	path: string
	leadGroups: LocatedLead[][]
	// The other files whose lines a judgment of this file can show.
	shownPaths: Set<string>
	// Resolves once this worker has no more requests for the file.
	completion: PromiseWithResolvers<void>
}
type JudgmentRun = {
	input: JudgeFilesInput
	files: JudgedFile[]
	// The position of the file that reported each finding. A report from an earlier version has none.
	reportingFilePositions: Map<VerifiedInspectionFinding, number>
}

/**
 * Judges every file with an open lead, the strong ones first, with a limited number of requests in flight. The findings
 * and the verdicts are the same as in a run that judges one file after another.
 */
export async function judgeFiles(
	input: JudgeFilesInput,
	dueLeads: LocatedLead[],
	priorDecisions: LeadDecisions,
): Promise<void> {
	const { options, decisions } = input
	const { pass } = options
	const leadGroups = groupLeadsByFile(dueLeads, priorDecisions)
	moveOpenJudgmentToFile(input, leadGroups)
	const files = toJudgedFiles(input, leadGroups)

	// Restore which file reported each saved finding.
	const filePaths = files.map((file) => file.path)
	const reportingFilePositions = new Map(
		pass.findings.map((finding) => [finding, filePaths.indexOf(pass.reportingFilePaths?.[finding.fingerprint] ?? "")]),
	)
	// Skip the files whose leads are all decided.
	const undecidedFiles = files.filter((file) => file.leadGroups.flat().some((lead) => isOpenLead(lead, decisions)))
	for (const file of files) {
		if (!undecidedFiles.includes(file)) {
			file.completion.resolve()
		}
	}

	// Return the verdicts through the caller's record.
	const judgmentRun = { input, files, reportingFilePositions }
	await runFileRequests(options, undecidedFiles, (file, requests) =>
		judgeFile(judgmentRun, file, requests).finally(file.completion.resolve),
	)
	Object.assign(decisions, pass.leadDecisions)
}

function isOpenLead(lead: LocatedLead, decisions: LeadDecisions | undefined): boolean {
	const decision = decisions?.[lead.id]
	return !decision || needsLeadSession(decision)
}

function toJudgedFiles({ files: mapFiles }: JudgeFilesInput, leadGroups: LocatedLead[][]): JudgedFile[] {
	return [...Map.groupBy(leadGroups, (group) => group[0]?.path ?? "")].map(([path, fileLeadGroups]) => {
		const leads = fileLeadGroups.flat()
		const mapFile = mapFiles.get(path)
		// List the peers, the context and the linked files that the judgment window draws on.
		const shownPaths = new Set([
			...leads.flatMap((lead) => [...(lead.peers ?? []).map((peer) => peer.path), ...(lead.context ?? [])]),
			...(mapFile?.callers ?? []),
			...(mapFile?.calls ?? []).map((call) => call.path),
			...(mapFile?.references ?? []),
		])
		return { path, leadGroups: fileLeadGroups, shownPaths, completion: Promise.withResolvers<void>() }
	})
}

// Move the one open conversation of an older checkpoint to the file that it belongs to.
function moveOpenJudgmentToFile(
	{ options: { pass }, files, decisions }: JudgeFilesInput,
	leadGroups: LocatedLead[][],
): void {
	const { activeAnalysis, leadSession, messages } = pass
	if (!activeAnalysis && !leadSession) {
		return
	}
	// Match the saved identity with the leads of one request or of one tool session.
	const toLeadsIdentity = (leads: LocatedLead[]): string => evidenceDigest(leads.map((lead) => lead.id))
	const owningGroup = leadGroups.find((group) => {
		if (activeAnalysis) {
			return toLeadsIdentity(group) === activeAnalysis.identity
		}
		// A tool session has only the leads of one unresolved mechanism.
		const unresolvedLeads = group.filter((lead) => needsLeadSession(decisions[lead.id]))
		return groupMatchingLeads(unresolvedLeads, files).some((leads) => toLeadsIdentity(leads) === leadSession?.identity)
	})
	// Drop a conversation whose leads have changed. Its file starts again.
	const path = owningGroup?.[0]?.path
	if (path) {
		pass.openFileJudgments = { ...pass.openFileJudgments, [path]: { activeAnalysis, leadSession, messages } }
	}
	Object.assign(pass, { activeAnalysis: undefined, leadSession: undefined, messages: [] })
}

// Keep the order of one file: the first judgment, its follow-ups, then the tool session.
async function judgeFile(judgmentRun: JudgmentRun, file: JudgedFile, requests: FileRequests): Promise<void> {
	const { input } = judgmentRun
	const { filePass, decisions } = startFilePass(judgmentRun, file)
	const options: InspectionFinderOptions = {
		...input.options,
		pass: filePass,
		stopRequested: requests.shouldStop,
		sendFileRequest: requests.send,
		savePass: (_, responseDollars) =>
			saveFileResponse({ judgmentRun, file, filePass, decisions, requests, responseDollars }),
		waitForLinkedFiles: (findingType) => waitForLinkedFiles({ judgmentRun, file, filePass, findingType }),
	}
	for (const group of file.leadGroups) {
		if (!group.some((lead) => isOpenLead(lead, decisions))) {
			continue
		}
		// Escalate only the mechanisms still open after the targeted request.
		const system = judgmentInstructions(input, group)
		const judgment = { ...input, options, group, system, decisions }
		if (group.some((lead) => !decisions[lead.id])) {
			await analyzeLeads(judgment)
		}
		// Start the tool session only for leads the follow-up did not resolve.
		await resolveOpenLeads(judgment)
	}
}

// Start from the file's own open conversation and verdicts. The shared pass keeps the limits and the totals.
function startFilePass(
	{ input: { options }, files, reportingFilePositions }: JudgmentRun,
	file: JudgedFile,
): { filePass: InspectionFindingPassCheckpoint; decisions: LeadDecisions } {
	const { pass } = options
	const openJudgment = structuredClone(pass.openFileJudgments?.[file.path])
	const filePass: InspectionFindingPassCheckpoint = {
		...pass,
		messages: openJudgment?.messages ?? [],
		activeAnalysis: openJudgment?.activeAnalysis,
		leadSession: openJudgment?.leadSession,
		findings: toEarlierFindings(pass, reportingFilePositions, files.indexOf(file)),
		decisions: [],
		usage: emptyInspectionTurnUsage(),
		spentDollars: 0,
		budgetDollars: Infinity,
		passDeadlineAt: undefined,
		ending: null,
	}
	const fileDecisions = file.leadGroups.flat().flatMap((lead) => {
		const decision = pass.leadDecisions?.[lead.id]
		return decision ? [[lead.id, decision] as const] : []
	})
	return { filePass, decisions: Object.fromEntries(fileDecisions) }
}

// List the reports that a run in file order would have at this file: its own and those of the files before it.
function toEarlierFindings(
	{ findings }: InspectionFindingPassCheckpoint,
	reportingFilePositions: JudgmentRun["reportingFilePositions"],
	filePosition: number,
): VerifiedInspectionFinding[] {
	return findings.filter((finding) => (reportingFilePositions.get(finding) ?? -1) <= filePosition)
}

type WaitForLinkedFilesOptions = {
	judgmentRun: JudgmentRun
	file: JudgedFile
	filePass: InspectionFindingPassCheckpoint
	findingType?: LocatedLead["findingType"]
}

// Wait for the earlier files that can report a finding at this file's lines, of one type or of any. Files start in
// order, so no two files wait for each other.
async function waitForLinkedFiles({
	judgmentRun: { input, files, reportingFilePositions },
	file,
	filePass,
	findingType,
}: WaitForLinkedFilesOptions): Promise<void> {
	const filePosition = files.indexOf(file)
	const linkedFiles = files.slice(0, filePosition).filter(({ leadGroups, shownPaths }) => {
		// A file reports only the types of its own leads.
		const leads = leadGroups.flat()
		const canReportFindingType = !findingType || leads.some((lead) => lead.findingType === findingType)
		return (
			canReportFindingType &&
			(shownPaths.has(file.path) || leads.some((lead) => isPerformanceControlSubject(lead.subject)))
		)
	})
	// Take their reports once they are done.
	await Promise.all(linkedFiles.map((linkedFile) => linkedFile.completion.promise))
	filePass.findings = toEarlierFindings(input.options.pass, reportingFilePositions, filePosition)
}

type SaveFileResponseOptions = {
	judgmentRun: JudgmentRun
	file: JudgedFile
	filePass: InspectionFindingPassCheckpoint
	decisions: LeadDecisions
	requests: FileRequests
	responseDollars: number
}

// Add one file's response to the shared pass: its usage, reports, verdicts and open conversation.
async function saveFileResponse({
	judgmentRun: { files, reportingFilePositions },
	file: { path },
	filePass,
	decisions,
	requests,
	responseDollars,
}: SaveFileResponseOptions): Promise<void> {
	const newFindings = filePass.findings.filter((finding) => !reportingFilePositions.has(finding))
	for (const finding of newFindings) {
		reportingFilePositions.set(
			finding,
			files.findIndex((file) => file.path === path),
		)
	}

	// Copy the conversation, because the file changes it in place before its next save.
	const { messages, activeAnalysis, leadSession } = filePass
	const isJudgmentOpen = !!activeAnalysis || !!leadSession
	const openJudgment = isJudgmentOpen ? structuredClone({ messages, activeAnalysis, leadSession }) : undefined
	await requests.saveResponse(responseDollars, (nextPass) => {
		addUsage(nextPass.usage, filePass.usage)
		nextPass.leadDecisions = { ...nextPass.leadDecisions, ...decisions }
		nextPass.decisions = [...(nextPass.decisions ?? []), ...(filePass.decisions ?? [])]
		// Keep the reports in file order for any order of the responses.
		nextPass.findings = [...nextPass.findings, ...newFindings].sort(
			(firstFinding, secondFinding) =>
				(reportingFilePositions.get(firstFinding) ?? -1) - (reportingFilePositions.get(secondFinding) ?? -1),
		)
		// Name the first file of a report that two files share, so a later worker restores the same order.
		nextPass.reportingFilePaths = Object.fromEntries(
			nextPass.findings
				.toReversed()
				.map((finding) => [finding.fingerprint, files[reportingFilePositions.get(finding) ?? -1]?.path ?? ""]),
		)
		nextPass.openFileJudgments = toOpenFileJudgments(nextPass.openFileJudgments, path, openJudgment)
	})
	// Count the next response from zero.
	filePass.usage = emptyInspectionTurnUsage()
	filePass.decisions = []
}

function toOpenFileJudgments(
	openFileJudgments: InspectionFindingPassCheckpoint["openFileJudgments"],
	path: string,
	openJudgment: OpenFileJudgment | undefined,
): InspectionFindingPassCheckpoint["openFileJudgments"] {
	const { [path]: _, ...otherOpenJudgments } = openFileJudgments ?? {}
	return openJudgment ? { ...otherOpenJudgments, [path]: openJudgment } : otherOpenJudgments
}

function addUsage(totalUsage: InspectionFindingUsage, responseUsage: InspectionFindingUsage): void {
	for (const counterName of usageCounters) {
		totalUsage[counterName] += responseUsage[counterName]
	}
	totalUsage.analysisMicros = (totalUsage.analysisMicros ?? 0) + (responseUsage.analysisMicros ?? 0)
	// Add the tool sessions that this response ended without a verdict.
	for (const [modelAndRule, endedSessionCount] of Object.entries(responseUsage.endedLeadSessions ?? {})) {
		totalUsage.endedLeadSessions ??= {}
		totalUsage.endedLeadSessions[modelAndRule] = (totalUsage.endedLeadSessions[modelAndRule] ?? 0) + endedSessionCount
	}
}

// Add the rules that only this group's leads need in front of the shared instructions.
function judgmentInstructions(
	{ options, files, system, growthRule, authenticationRule }: JudgeFilesInput,
	group: LocatedLead[],
): string {
	// Require positive growth evidence for a weak collection lead. Keep every lead in the request.
	const shouldVerifyGrowth = group.some((lead) => {
		if (lead.strength !== "weak" || lead.findingType !== "unboundedQuery") {
			return false
		}
		// Resolve a weak filtered read in its enclosing operation. A full scan needs no parent estimate.
		const sourceLines = options.modelFiles.get(lead.path)?.split("\n")
		const enclosingSymbol = files
			.get(lead.path)
			?.symbols.find((symbol) => symbol.name === lead.symbol && symbol.line <= lead.line && symbol.endLine >= lead.line)
		// Look for a filter in that operation, or in the whole file without one.
		const operationText = enclosingSymbol
			? sourceLines?.slice(enclosingSymbol.line - 1, enclosingSymbol.endLine).join("\n")
			: sourceLines?.join("\n")
		return (
			!!operationText && /\b(?:where|filter|filter_by|findMany|findAll|match|having|include)\b/i.test(operationText)
		)
	})
	// Ask for the identity evidence only for an authentication lead.
	const shouldVerifyIdentity = group.some((lead) => lead.findingType === "brokenAuthentication")
	// Explain a page finding once if a lead brings its rule.
	const pageFindingRule = group.find((lead) => lead.pageFindingRule)?.pageFindingRule
	return [shouldVerifyGrowth && growthRule, shouldVerifyIdentity && authenticationRule, pageFindingRule, system]
		.filter(Boolean)
		.join("\n\n")
}
