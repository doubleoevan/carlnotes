import type { InspectionKind } from "@carlnotes/contracts/enums"
import { z } from "zod"

import { withoutCodeFence } from "./codeFence"
import { toFileModulePath } from "./inspectableFiles"
import { toReportTool } from "./inspectionFindingAnswers"
import { type CitedSite, distinctCitedSites, MAX_CITED_SITES, relatedSitesSchema } from "./inspectionFindingReports"
import type { AnalysisEvidence, LeadDecisions, LocatedLead } from "./inspectionLeads"
import type { Judgment } from "./inspectionLeadWindow"
import { isRolloutInstruction } from "./inspectionRollout"
import { readInspectionRulebook } from "./inspectionRulebook"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { keepServerNames } from "./serverPlaceholders"
import { type FailedRule, toFailedField, toFailedRuleName } from "./verificationRules"
import { isFileFindingType, readModuleMemberPaths } from "./verifyQualityInspectionFinding"

const reportLocation = z.object({
	filePath: z.string(),
	subject: z.string(),
	symbolName: z.string(),
	focusLine: z.int().positive(),
	findingType: z.string(),
	startLine: z.number(),
	endLine: z.number(),
})
type ReportLocation = z.infer<typeof reportLocation>
const rejection = z.strictObject({
	id: z.int().nonnegative(),
	reason: z.string().trim().min(1),
	lines: z
		.array(z.strictObject({ path: z.string(), line: z.int().positive() }))
		.min(1)
		.max(MAX_CITED_SITES),
})

const submission = z.strictObject({ id: z.int().nonnegative(), report: z.object({}).passthrough() })
const supporting = z.object({ filePath: z.string(), focusLine: z.int() })
const site = z.object({ path: z.string(), line: z.int() })

const lineRange = z
	.strictObject({ path: z.string().min(1), startLine: z.int().positive(), endLine: z.int().positive() })
	.refine(({ startLine, endLine }) => endLine >= startLine && endLine - startLine < 80)
const request = z.strictObject({ id: z.int().nonnegative(), read: z.array(lineRange).min(1).max(6) })
export type LineRange = z.infer<typeof lineRange>

const sourceSite = reportLocation.omit({ findingType: true, subject: true })

// the most lines that one correction names
const MAX_UNSEEN_LINES = 20

// Use the actual synchronous operation when a caller and its imported implementation were both cited.
function blockingOperation(
	location: ReportLocation,
	fields: Record<string, unknown>,
	files: Judgment["files"],
	visible: Map<string, string>,
): Record<string, unknown> {
	if (location.findingType !== "synchronousIoOnHotPath") {
		return fields
	}
	// Match a direct call on the cited line to one unambiguous top-level implementation.
	const sites = z.array(sourceSite).safeParse(fields.supportingSites)
	const caller = files.get(location.filePath)
	const line = (path: string, number: number): string => visible.get(path)?.split("\n")[number - 1] ?? ""
	const call = line(location.filePath, location.focusLine)
	const blocks = /\b[\w$]+Sync\s*\(/
	if (!sites.success || !caller || blocks.test(call)) {
		return fields
	}
	// Require a mapped dependency and the specific operation, not just a shared import or helper name.
	const names = new Set([...call.matchAll(/\b([\w$]+)\s*\(/g)].map((match) => match[1]))
	const matches = sites.data.filter(({ filePath, focusLine, symbolName }) => {
		if (!names.has(symbolName) || !caller.references.includes(filePath) || !blocks.test(line(filePath, focusLine))) {
			return false
		}
		// Check the call against the helper's actual declaration.
		const symbols = files.get(filePath)?.symbols.filter((symbol) => symbol.name === symbolName)
		const owner = symbols?.length === 1 ? symbols[0] : undefined
		return owner?.kind === "function" && !owner.container && owner.line <= focusLine && owner.endLine >= focusLine
	})
	// Preserve the caller's original range and every other supporting site for the ordinary verifier.
	const target = matches.length === 1 ? matches[0] : undefined
	if (!target) {
		return fields
	}
	const supportingSites = [sourceSite.parse(location), ...sites.data.filter((citation) => citation !== target)]
	return { ...fields, ...target, supportingSites }
}

// Use the repeated query's owning subject if a component loop is filed under rendering.
function toOwningSubject(inspectionKind: InspectionKind, { findingType, subject, symbolName }: ReportLocation): string {
	const isComponentLoop =
		inspectionKind === "performance" &&
		findingType === "nPlusOneQuery" &&
		subject === "frontendRenderingAndBundle" &&
		symbolName === "<module>"
	return isComponentLoop ? "databaseQueries" : subject
}

// Verify each answer against only the numbered source in this request.
export function createLeadVerifier(
	input: Judgment & { decisions: LeadDecisions },
	leadGroups: LocatedLead[][],
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
) {
	const { options, files, decisions } = input
	const { pass, inspectionKind } = options
	const requested: Record<number, LineRange[]> = {}
	// Return only known rules and line numbers that exist. A verifier error can contain private code or a model-supplied value.
	const corrections: Record<number, FailedRule> = {}
	const viewedLines = new Set(evidence.seen.map((citation) => JSON.stringify([citation.path, citation.line])))
	// Bind verification to the same masked source.
	const hasViewedLine = (path: string, line: number) => viewedLines.has(JSON.stringify([path, line]))
	const allowedSourceFiles = new Map([...options.snapshotFiles].filter(([path]) => visible.has(path)))
	let leadsUnderReview: LocatedLead[] = []
	let namingContext: CitedSite[] = []
	const report = toReportTool({
		inspectionKind,
		snapshotFiles: allowedSourceFiles,
		mapFilesByPath: new Map([...files].filter(([path]) => visible.has(path))),
		sourceCandidates: options.sourceRead.candidates.filter((candidate) => visible.has(candidate.path)),
		permittedSubjects: input.group.map((lead) => lead.subject),
		onShortNamingGroup: (required) => {
			// require the entire anchor, including every nonempty line the verifier could count
			const path = leadsUnderReview[0]?.path
			const text = path && allowedSourceFiles.get(path)
			if (!path || !text) {
				return
			}

			// keep incomplete windows and correctable omissions eligible for more evidence
			const lines = text.split("\n").flatMap((line, index) => (line.trim() ? [{ path, line: index + 1 }] : []))
			if (lines.length && lines.length < required && lines.every((citation) => hasViewedLine(path, citation.line))) {
				const reason = `The file has ${lines.length} nonempty lines. This naming group requires ${required} distinct examples.`
				for (const lead of leadsUnderReview) {
					decisions[lead.id] = { outcome: "rejected", reason, lines, evidence }
				}
			}
		},
		onDecision: (decision) => {
			pass.decisions ??= []
			pass.decisions.push(decision)
		},
		addInspectionFinding: (finding) => {
			keepServerNames(finding, options.realNames)
			// Preserve the rule and caller as context, never as examples for the naming threshold.
			const qualityEvidence = finding.qualityEvidence
			if (namingContext.length && qualityEvidence) {
				const sites = distinctCitedSites([...qualityEvidence.sites, ...namingContext])
				finding.qualityEvidence = { ...qualityEvidence, primarySiteCount: qualityEvidence.sites.length, sites }
			}
			// Settle each lead with the same verified operation.
			pass.findings.push(finding)
			for (const lead of leadsUnderReview) {
				decisions[lead.id] = { outcome: "accepted", evidence }
			}
		},
	})
	// Name a field that cites a line outside the complete lines of this judgment, with the lines to read or leave out.
	function toUnseenCitation(field: string, citations: (CitedSite | undefined)[]): FailedRule | undefined {
		const unseenCitations = citations.filter((citation) => !citation || !hasViewedLine(citation.path, citation.line))
		if (!unseenCitations.length) {
			return undefined
		}
		// Give only the numbers of lines that exist. A path or any other number can hold a private value.
		const lines = unseenCitations.slice(0, MAX_UNSEEN_LINES).flatMap((citation) => {
			const lineCount = allowedSourceFiles.get(citation?.path ?? "")?.split("\n").length ?? 0
			return citation && citation.line > 0 && citation.line <= lineCount ? [citation.line] : []
		})
		return { field, problem: "unseenCitation", lines: [...new Set(lines)] }
	}

	// Check the focus and each supplied site of a report.
	function findUnseenCitation(
		{ filePath, focusLine }: ReportLocation,
		fields: Record<string, unknown>,
	): FailedRule | undefined {
		let unseenCitation = toUnseenCitation("focusLine", [{ path: filePath, line: focusLine }])
		for (const field of ["relatedSites", "controlSites", "pathSites", "supportingSites"]) {
			const citations = fields[field]
			if (unseenCitation || !Array.isArray(citations)) {
				continue
			}
			// Read a supporting excerpt at its focus line, and a path and line pair in every other field.
			const sites = citations.map((citation) => {
				if (field !== "supportingSites") {
					return site.safeParse(citation).data
				}
				const excerpt = supporting.safeParse(citation).data
				return excerpt && { path: excerpt.filePath, line: excerpt.focusLine }
			})
			// Name only the first field with a line that the model has not seen.
			unseenCitation = toUnseenCitation(field, sites)
		}
		return unseenCitation
	}

	// Require both ends of a previously verified loop for a second report at the child.
	function isMappedQueryLoop(relatedLeads: LocatedLead[], location: ReportLocation): boolean {
		const { filePath, focusLine, findingType, symbolName } = location
		// Limit this match to a module loop reached from another file.
		if (
			findingType !== "nPlusOneQuery" ||
			symbolName !== "<module>" ||
			relatedLeads.some((lead) => lead.path === filePath)
		) {
			return false
		}
		return pass.findings.some((existing) => {
			// Match the original operation before checking its type.
			if (existing.filePath !== filePath || existing.focusLine !== focusLine) {
				return false
			}
			// Link only a matching primary report.
			if (existing.findingType !== findingType || existing.symbolName !== symbolName) {
				return false
			}
			const sites = existing.qualityEvidence?.sites.slice(0, existing.qualityEvidence.primarySiteCount)
			return relatedLeads.every((lead) => sites?.some((site) => site.path === lead.path && site.line === lead.line))
		})
	}

	// Require a matching type, subject and directly cited source for a cross-file anchor.
	function linkedLocation(relatedLeads: LocatedLead[], location: ReportLocation, sites: unknown): boolean {
		if (inspectionKind !== "performance" || !Array.isArray(sites)) {
			return false
		}
		const { findingType, filePath, subject, focusLine } = location
		// Check ownership before resolving supporting sites.
		const matches = relatedLeads.every((lead) => {
			if (lead.findingType !== findingType || lead.subject !== subject) {
				return false
			}
			// Require the lead’s own line in the report.
			return sites.some((citation) => {
				const cited = supporting.safeParse(citation)
				return cited.success && cited.data.filePath === lead.path && cited.data.focusLine === lead.line
			})
		})
		// Promote only explicit replacement instructions or an already verified parent loop.
		if (!matches) {
			return false
		}
		if (findingType === "deployInterruptsLongWork") {
			return isRolloutInstruction(visible.get(filePath)?.split("\n")[focusLine - 1] ?? "")
		}
		return isMappedQueryLoop(relatedLeads, location)
	}

	// Keep secondary references only after the ordinary module verifier accepts the local examples.
	function withNamingExamples(filePath: string, fields: Record<string, unknown>): Record<string, unknown> {
		const related = relatedSitesSchema.safeParse(fields.relatedSites)
		if (!related.success) {
			return fields
		}
		// Separate surrounding guidance from the module’s own examples.
		const memberFolders = readModuleMemberPaths(allowedSourceFiles)
		const modulePath = toFileModulePath({ path: filePath, memberFolders })
		const contextPaths = new Set(files.get(filePath)?.callers)
		for (const rule of readInspectionRulebook(allowedSourceFiles, filePath)) {
			contextPaths.add(rule.path)
		}

		// Send unrelated modules to the ordinary verifier for refusal.
		const examples = []
		for (const site of related.data) {
			if (contextPaths.has(site.path) && toFileModulePath({ path: site.path, memberFolders }) !== modulePath) {
				namingContext.push(site)
			} else {
				examples.push(site)
			}
		}
		// Count only the examples from this module.
		return { ...fields, relatedSites: examples }
	}

	// Match only the supplied operation or a directly verified supporting location.
	function matchesLead(relatedLeads: LocatedLead[], location: ReportLocation, supportingSites: unknown): boolean {
		const { filePath, findingType, subject, startLine, endLine, symbolName } = location
		const linked = linkedLocation(relatedLeads, location, supportingSites)
		// Require a matching type and subject in the cited range.
		const direct = relatedLeads.some(
			(lead) =>
				lead.path === filePath &&
				lead.findingType === findingType &&
				lead.subject === subject &&
				lead.line >= startLine &&
				lead.line <= endLine,
		)
		// Match file-level reports to file-level leads.
		const wholeFile =
			linked || relatedLeads.some((lead) => lead.symbol === "<module>" || isFileFindingType(lead.findingType))
		return (direct || linked) && wholeFile === (symbolName === "<module>")
	}

	// Verify the exact site before crediting a report.
	function verifyReport(id: number, value: unknown): void {
		const relatedLeads = leadGroups[id]
		if (!relatedLeads?.every((lead) => !decisions[lead.id])) {
			return
		}
		// Name the first location field that is missing or malformed.
		const parsed = reportLocation.safeParse(value)
		if (!parsed.success) {
			corrections[id] = toFailedField(parsed.error, value)
			return
		}
		const location = { ...parsed.data, subject: toOwningSubject(inspectionKind, parsed.data) }
		const fields = value as Record<string, unknown>
		// Refuse any location outside the visible lines.
		const unseenCitation = findUnseenCitation(location, fields)
		if (unseenCitation) {
			corrections[id] = unseenCitation
			return
		}
		// Require a direct match or a verified link to this lead.
		if (!matchesLead(relatedLeads, location, fields.supportingSites)) {
			corrections[id] = "leadLocation"
			return
		}

		// Keep the report verifier in charge of thresholds, site validity and identity.
		leadsUnderReview = relatedLeads
		namingContext = []
		const submission =
			location.findingType === "moduleNamingAndComments"
				? withNamingExamples(location.filePath, fields)
				: blockingOperation(location, fields, files, visible)
		// Name only the failed rule in a correction.
		const result = report.run({ ...submission, subject: location.subject })
		if (result.isError) {
			corrections[id] = withDeclarationRange(result.failedRule, fields, files)
		}
	}
	// Record a rejection only with independently visible lines.
	function verifyRejection(verdict: unknown, id: number): void {
		const parsed = rejection.safeParse(verdict)
		if (!parsed.success) {
			corrections[id] = "verdictFields"
			return
		}
		// Never credit an empty line, an unread peer, or a rejection with no cited source.
		const { reason, lines } = parsed.data
		const unseenCitation = toUnseenCitation("lines", lines)
		if (unseenCitation) {
			corrections[id] = unseenCitation
			return
		}
		// Settle every lead of this mechanism with the same lines.
		for (const lead of leadGroups[id] ?? []) {
			decisions[lead.id] ??= { outcome: "rejected", reason, lines, evidence }
		}
	}
	// Accept a line request only within the same masked subject. A refused request asks for no lines.
	function requestLines(verdict: unknown, id: number): void {
		const ranges = request.safeParse(verdict)
		const isRequestPermitted =
			ranges.success && ranges.data.read.every(({ path }) => visible.has(path) && files.has(path))
		requested[id] = isRequestPermitted ? ranges.data.read : []
		// Name the rule for a complete request that asks for a file outside this evidence.
		if (ranges.success && !isRequestPermitted) {
			corrections[id] = "unknownFile"
		}
	}
	// Route reports, requests for more evidence and rejections through separate checks.
	function verifyVerdict(verdict: object, id: number): void {
		const proposed = submission.safeParse(verdict)
		if (proposed.success) {
			verifyReport(id, proposed.data.report)
			return
		}
		// Record a rejection only if the answer asks for no more lines.
		if ("read" in verdict) {
			requestLines(verdict, id)
		} else {
			verifyRejection(verdict, id)
		}
	}
	// Leave incomplete or ambiguous decisions due.
	function settle(text: string): void {
		const verdicts = parseVerdicts(text)
		if (!verdicts) {
			for (const id of leadGroups.keys()) {
				corrections[id] = "jsonArray"
			}
			return
		}
		// Reject conflicting answers for a single mechanism, and skip an answer for none.
		for (const [id, [verdict, conflictingVerdict]] of Map.groupBy(verdicts, (row) => row?.id)) {
			if (!verdict || typeof id !== "number" || !leadGroups[id]) {
				continue
			}
			// Check the only answer for this mechanism.
			if (conflictingVerdict) {
				corrections[id] = "duplicateId"
			} else {
				verifyVerdict(verdict, id)
			}
		}
	}

	return { settle, requested, corrections }
}

// Return the rows of an answer, or nothing for an answer that is not one JSON array.
function parseVerdicts(text: string): ({ id?: unknown } | null)[] | undefined {
	try {
		const verdicts: unknown = JSON.parse(withoutCodeFence(text))
		return Array.isArray(verdicts) ? verdicts : undefined
	} catch {
		return undefined
	}
}

// Add the declaration's own lines to a range that left them.
function withDeclarationRange(
	failedRule: FailedRule,
	fields: Record<string, unknown>,
	files: Judgment["files"],
): FailedRule {
	const isOutsideDeclaration = toFailedRuleName(failedRule) === "symbolRange"
	return (isOutsideDeclaration && rejectedRange(fields, files)) || failedRule
}

// Return only the map bounds of a visible focus. Keep submitted text out of corrective messages.
function rejectedRange(fields: Record<string, unknown>, files: Judgment["files"]): FailedRule | undefined {
	const sites = [fields, ...(Array.isArray(fields.supportingSites) ? fields.supportingSites : [])]
	for (const [index, site] of sites.entries()) {
		const parsed = sourceSite.safeParse(site)
		if (!parsed.success) {
			continue
		}
		const { filePath, symbolName, focusLine, startLine, endLine } = parsed.data
		// Preserve overloads. Never suggest a declaration that does not include the operation.
		const ranges = readSymbolRanges({ mapFile: files.get(filePath), symbolName })
		if (ranges.some((range) => range.startLine <= startLine && range.endLine >= endLine)) {
			continue
		}
		// Report only an unambiguous declaration, with no raw identifier.
		const enclosing = ranges.filter((range) => range.startLine <= focusLine && range.endLine >= focusLine)
		if (enclosing.length === 1 && enclosing[0]) {
			const { startLine, endLine } = enclosing[0]
			return { field: "symbolRange", site: index, focusLine, allowedStartLine: startLine, allowedEndLine: endLine }
		}
	}
}
