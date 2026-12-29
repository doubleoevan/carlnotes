import { z } from "zod"

import { toFileModulePath } from "./inspectableFiles"
import { toReportTool } from "./inspectionFindingAnswers"
import { type CitedSite, distinctCitedSites, MAX_CITED_SITES, relatedSitesSchema } from "./inspectionFindingReports"
import type { AnalysisEvidence, LeadDecisions, LocatedLead } from "./inspectionLeads"
import type { Judgment } from "./inspectionLeadWindow"
import { isRolloutInstruction } from "./inspectionRollout"
import { readInspectionRulebook } from "./inspectionRulebook"
import { readSymbolRanges } from "./inspectionSymbolRanges"
import { keepServerNames } from "./serverPlaceholders"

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

export type LeadCorrection =
	| "unknownReachability"
	| "unreadControl"
	| "reportEvidence"
	| "leadLocation"
	| "unseenCitation"
	| { field: "symbolRange"; site: number; focusLine: number; allowedStartLine: number; allowedEndLine: number }
const sourceSite = reportLocation.omit({ findingType: true, subject: true })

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
	// Return only known categories and mapped line numbers. A verifier error can contain private code or a model-supplied value.
	const corrections: Record<number, LeadCorrection> = {}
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
	// Check each supplied site against the complete lines of this judgment.
	function visibleCitations(fields: Record<string, unknown>): boolean {
		for (const key of ["relatedSites", "controlSites", "pathSites", "supportingSites"]) {
			const entries = fields[key]
			if (!Array.isArray(entries)) {
				continue
			}
			// Check each supporting excerpt at its focus line.
			const allSitesVisible = entries.every((citation) => {
				if (key === "supportingSites") {
					const cited = supporting.safeParse(citation)
					return cited.success && hasViewedLine(cited.data.filePath, cited.data.focusLine)
				}
				// Read path and line pairs for other reports.
				const cited = site.safeParse(citation)
				return cited.success && hasViewedLine(cited.data.path, cited.data.line)
			})
			// Refuse the whole report if a citation is missing.
			if (!allSitesVisible) {
				return false
			}
		}
		return true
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
		const parsed = reportLocation.safeParse(value)
		if (!relatedLeads || !parsed.success || !relatedLeads.every((lead) => !decisions[lead.id])) {
			return
		}
		const location = parsed.data
		const fields = value as Record<string, unknown>
		// Refuse any location outside the visible lines.
		if (!hasViewedLine(location.filePath, location.focusLine) || !visibleCitations(fields)) {
			corrections[id] = "unseenCitation"
			return
		}

		// Use the repeated query's owning subject when a component loop is filed under rendering.
		const componentLoop =
			inspectionKind === "performance" &&
			location.findingType === "nPlusOneQuery" &&
			location.subject === "frontendRenderingAndBundle" &&
			location.symbolName === "<module>"
		if (componentLoop) {
			location.subject = "databaseQueries"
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
		// Name only the failed condition in a correction.
		const result = report.run({ ...submission, subject: location.subject })
		if (result.isError) {
			corrections[id] = rejectedField(fields, files)
		}
	}
	// Record a rejection only with independently visible lines.
	function verifyRejection(verdict: unknown, id: number): void {
		const parsed = rejection.safeParse(verdict)
		const rejectedLeads = leadGroups[id]
		if (!parsed.success || !rejectedLeads) {
			return
		}
		const { reason, lines } = parsed.data
		// Never credit an empty line, an unread peer, or a rejection with no cited source.
		if (!lines.every((line) => hasViewedLine(line.path, line.line))) {
			corrections[id] = "unseenCitation"
		} else {
			for (const lead of rejectedLeads) {
				decisions[lead.id] ??= { outcome: "rejected", reason, lines, evidence }
			}
		}
	}
	// Accept a line request only within the same masked subject.
	function requestLines(verdict: unknown, id: number): void {
		const ranges = request.safeParse(verdict)
		// Check a rejection instead if the reply contains no valid request for this group.
		if (
			!ranges.success ||
			!leadGroups[id] ||
			!ranges.data.read.every(({ path }) => visible.has(path) && files.has(path))
		) {
			verifyRejection(verdict, id)
			return
		}
		// Keep only permitted ranges for the follow-up.
		requested[id] = ranges.data.read
	}
	// Leave incomplete or ambiguous decisions due.
	function settle(text: string) {
		let verdicts: unknown
		try {
			verdicts = JSON.parse(text)
		} catch {
			return
		}
		// Ignore malformed collections.
		if (!Array.isArray(verdicts)) {
			return
		}
		// Reject conflicting answers for a single mechanism.
		const verdictIds = verdicts.map((verdict) => verdict?.id)
		for (const verdict of verdicts) {
			const id = verdict?.id
			if (!Number.isSafeInteger(id) || verdictIds.indexOf(id) !== verdictIds.lastIndexOf(id)) {
				continue
			}
			// Route reports and rejections through separate checks.
			const proposed = submission.safeParse(verdict)
			if (proposed.success) {
				verifyReport(id, proposed.data.report)
				continue
			}
			// Keep a request for more evidence distinct from a rejection.
			requestLines(verdict, id)
		}
	}
	return { settle, requested, corrections }
}

// Keep diagnostic codes independent of the text submitted by the analyzer.
function rejectedField(fields: Record<string, unknown>, files: Judgment["files"]): LeadCorrection {
	if (fields.reachability === "unknown") {
		return "unknownReachability"
	}
	// Distinguish an unread control from other evidence failures.
	if (fields.isEveryControlRead === false) {
		return "unreadControl"
	}
	return rejectedRange(fields, files) ?? "reportEvidence"
}

// Return only the map bounds of a visible focus. Keep submitted text out of corrective messages.
function rejectedRange(fields: Record<string, unknown>, files: Judgment["files"]): LeadCorrection | undefined {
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
