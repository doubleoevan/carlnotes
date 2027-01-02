import { toToolResultFence } from "@carlnotes/models/prompts/write"
import { addControlSites } from "./inspectionControlFiles"
import { addDeploymentSources } from "./inspectionDeploymentSources"
import { evidenceDigest, type InspectionFileNote } from "./inspectionFileNotes"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import type { AnalysisEvidence, LocatedLead } from "./inspectionLeads"
import type { LineRange } from "./inspectionLeadVerdicts"
import type { InspectionRepositoryMapFile } from "./inspectionRepositoryMap"
import { readInspectionRulebook } from "./inspectionRulebook"
import { addLinkedFileHashes } from "./leadDecisionHashes"
import { createSnapshotReadTools } from "./snapshotReadTools"
import { type FailedRule, toCorrection } from "./verificationRules"
import { isFileFindingType } from "./verifyQualityInspectionFinding"

// the most bytes that one message shows of a requested range
export const MAX_FOLLOW_UP_BYTES = 6400

export type Judgment = {
	options: InspectionFinderOptions
	group: LocatedLead[]
	notes: Map<string, InspectionFileNote>
	files: Map<string, InspectionRepositoryMapFile>
	system: string
	failedRules?: FailedRule[]
}

// what decides which files a request shows beside the judged one
export type LinkedFilesJudgment = Pick<Judgment, "group" | "files"> & {
	options: Pick<InspectionFinderOptions, "inspectionKind" | "snapshotFiles" | "modelFiles" | "pass">
}

// Merge only the same observed mechanism within one mapped declaration. Keep each original location.
export function groupMatchingLeads(group: LocatedLead[], files: Judgment["files"]): LocatedLead[][] {
	return [
		...Map.groupBy(group, (item) => {
			const symbol = files
				.get(item.path)
				?.symbols.find(
					(symbol) => symbol.name === item.symbol && symbol.line <= item.line && symbol.endLine >= item.line,
				)
			// keep each queue registration independent, including two consumers in one factory
			if (!symbol || item.symbol === "<module>" || item.findingType === "unwatchedQueue") {
				return item.id
			}
			return JSON.stringify([
				item.path,
				item.subject,
				item.findingType,
				item.symbol,
				symbol.line,
				item.reason.trim().toLowerCase(),
			])
		}).values(),
	]
}

export function permittedLeadFiles({
	options,
	group,
}: Pick<LinkedFilesJudgment, "options" | "group">): Map<string, string> {
	const { pass } = options
	const subjects = [...new Set(group.map((item) => item.subject))]
	const visible = new Map<string, string>()
	// Intersect all permissions. A follow-up can use only its own subject's authorized paths.
	const scopes = subjects.map((subject) => new Set(pass.scopePathsBySubject?.[subject]))
	for (const path of scopes[0] ?? []) {
		// Require valid masked text on every visible path.
		const text = options.modelFiles.get(path)
		if (text !== undefined && scopes.every((scope) => scope.has(path))) {
			visible.set(path, text)
		}
	}
	return visible
}

// Keep line numbers out of source-controlled strings and credit only complete nonempty lines.
function excerpt(text: string, path: string, lines: number[], limit: number, evidence: AnalysisEvidence) {
	const source = text.split("\n")
	const selected = new Set<number>()
	let remaining = limit
	// Spend the shared excerpt limit only once per line.
	function include(line: number) {
		const content = source[line - 1]
		if (content === undefined || selected.has(line)) {
			return
		}
		// Account for the line number as well as the text.
		const bytes = Buffer.byteLength(content) + 10
		if (bytes > remaining) {
			return
		}
		// Record actual, nonblank lines for citation checks.
		selected.add(line)
		remaining -= bytes
		if (content.trim()) {
			evidence.seen.push({ path, line })
		}
	}
	// Prefer the entire anchor. For oversized files prioritize every cited site before adding adjacent lines.
	if (Buffer.byteLength(text) + source.length * 10 <= limit) {
		for (let line = 1; line <= source.length; line++) {
			include(line)
		}
	} else {
		// Expand around the supplied sites before taking distant lines.
		const centers = [...new Set(lines)]
		for (let distance = 0; distance <= 32 && remaining > 10; distance++) {
			for (const line of centers) {
				include(line + distance)
				// Include both sides of a requested site.
				if (distance) {
					include(line - distance)
				}
			}
		}
	}
	return {
		path,
		partial: selected.size !== source.length,
		source: [...selected]
			.sort((firstLine, secondLine) => firstLine - secondLine)
			.map((line) => [line, source[line - 1]]),
	}
}

function neighborLocations(
	{ group, options, files }: LinkedFilesJudgment,
	file: InspectionRepositoryMapFile,
	visible: Map<string, string>,
) {
	const path = file.path
	// Start with linked peers and call sites. Deduplicate a neighbor before sending any lines.
	const locations = new Map<string, number[]>()
	function addLocation(name: string, line: number) {
		if (name === path || !visible.has(name)) {
			return
		}
		locations.getOrInsertComputed(name, () => []).push(line)
	}
	// Prioritize the peer lines that led to this judgment.
	for (const lead of group) {
		for (const peer of lead.peers ?? []) {
			addLocation(peer.path, peer.line)
		}
	}
	// Send the nearest callers' actual call sites, not just directory names.
	const callers = file.callers.filter((name) => visible.has(name))
	for (const name of callers.slice(0, 3)) {
		const calls = files.get(name)?.calls.filter((call) => call.path === path)
		addLocation(
			name,
			calls?.find((call) => group.some((item) => item.symbol === call.name))?.line ?? calls?.[0]?.line ?? 1,
		)
	}
	// Resolve deployment and budget evidence before less specific imports.
	addDeploymentSources({ group, files }, visible, addLocation)
	addControlSites({ group, options, files }, visible, addLocation)
	// Include only rules applicable to this path.
	if (options.inspectionKind === "quality") {
		for (const rule of readInspectionRulebook(options.snapshotFiles, path)) {
			addLocation(rule.path, 1)
		}
	}
	// Include other linked paths, then direct callees of this file.
	for (const item of group) {
		for (const name of item.context ?? []) {
			addLocation(name, 1)
		}
	}
	// Resolve the nearest callee declarations.
	const callees = file.calls.filter((call) => visible.has(call.path))
	for (const call of callees) {
		addLocation(call.path, files.get(call.path)?.symbols.find((symbol) => symbol.name === call.name)?.line ?? 1)
	}

	// Show imported implementations for re-exports, dependency use and behavior split across files.
	file.references.forEach((name) => {
		addLocation(name, 1)
	})
	return { locations, callers, callees }
}

// Check package and symbol references within the authorized selection before asking for a cleanup verdict.
function cleanupReferences(
	{ group, options }: Judgment,
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
): string[] {
	const terms = new Set<string>()
	for (const lead of group) {
		if (lead.subject !== "cleanup") {
			continue
		}
		// Look up only a literal name present on the masked line. A hidden value never becomes a query.
		const source = visible.get(lead.path)?.split("\n")[lead.line - 1] ?? ""
		const dependency = source.match(/["']([@\w./-]+)["']\s*:\s*["']/)?.[1]
		const term = lead.findingType === "unusedDependency" ? dependency : lead.symbol
		if (term && term !== "<module>" && term.length <= 214 && source.includes(term)) {
			terms.add(term)
		}
	}
	// The next Inspection repeats each lookup in every file. Keep more matches if this request cannot show them all.
	const [search, repeatedSearch] = [visible, options.modelFiles].map((files) =>
		createSnapshotReadTools(files).find((tool) => tool.definition.name === "searchText"),
	)
	const repeatedLimit = visible.size < options.modelFiles.size ? 200 : 5
	// Treat matches as a directory. Only a numbered excerpt can establish a citation.
	return [...terms].slice(0, 8).map((text) => {
		const input = { text, limit: repeatedLimit }
		evidence.queries.push({ name: "searchText", input, digest: evidenceDigest(repeatedSearch?.run(input)) })
		return search?.run({ text, limit: 5 }).text ?? ""
	})
}

// Supply bounded evidence from the closest authorized files.
function showLinkedFiles(
	judgment: LinkedFilesJudgment,
	locations: ReturnType<typeof neighborLocations>["locations"],
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
) {
	const neighbors: ReturnType<typeof excerpt>[] = []
	let remainingBytes = 14_400
	for (const [name, lines] of [...locations].slice(0, 24)) {
		if (remainingBytes <= 0) {
			break
		}
		// Charge the actual excerpt against the shared neighbor allowance.
		const text = visible.get(name)
		if (text !== undefined) {
			const neighbor = excerpt(text, name, lines, Math.min(remainingBytes, 2400), evidence)
			remainingBytes -= Buffer.byteLength(JSON.stringify(neighbor))
			neighbors.push(neighbor)
		}
	}
	// Name the next files without their lines. Pin each file as far as the request shows it.
	const linkedPaths = [...locations.keys()].slice(0, neighbors.length + 24)
	addLinkedFileHashes({ judgment, evidence, linkedPaths, fileExcerpts: neighbors, visibleFiles: visible })
	return { neighbors, otherPaths: linkedPaths.slice(neighbors.length) }
}

/**
 * Returns the hash of every changed file that a first request for these leads would show or name now, by path.
 */
export function toChangedFileHashes(
	judgment: LinkedFilesJudgment,
	visible: Map<string, string>,
	changedPaths: ReadonlySet<string>,
): AnalysisEvidence["hashes"] {
	const file = judgment.files.get(judgment.group[0]?.path ?? "")
	const linkedFiles = file && neighborLocations(judgment, file, visible)
	// Read no line of a request that links no changed file.
	if (!linkedFiles?.locations.keys().some((path) => changedPaths.has(path))) {
		return {}
	}
	const evidence: AnalysisEvidence = { hashes: {}, queries: [], seen: [] }
	showLinkedFiles(judgment, linkedFiles.locations, visible, evidence)
	return Object.fromEntries(Object.entries(evidence.hashes).filter(([path]) => changedPaths.has(path)))
}

export function leadJudgmentMessage(
	input: Judgment,
	leadGroups: LocatedLead[][],
	visible: Map<string, string>,
	evidence: AnalysisEvidence,
	requested?: LineRange[],
) {
	const { options, group, notes, files, system } = input
	const first = group[0]
	const file = first && files.get(first.path)
	const text = first && visible.get(first.path)
	if (!file || text === undefined) {
		throw Error("Missing judgment anchor")
	}
	// Show the same source once across all mechanisms.
	const path = file.path
	const anchor = excerpt(
		text,
		path,
		group.flatMap((item) => [
			item.line,
			...(item.peers ?? []).filter((row) => row.path === path).map((row) => row.line),
		]),
		48000,
		evidence,
	)
	const linkedFiles = neighborLocations(input, file, visible)
	const { neighbors, otherPaths } = showLinkedFiles(input, linkedFiles.locations, visible, evidence)
	// Return only authorized whole lines. Never dereference paths outside the masked selection.
	const followUp = requested?.flatMap(({ path, startLine, endLine }) => {
		const source = visible.get(path)
		const mapped = files.get(path)
		if (!source || !mapped) {
			return []
		}
		// Cache the hash even when the requested range has moved.
		evidence.hashes[path] = mapped.hash
		const lines = source.split("\n")
		const shown = lines.slice(startLine - 1, endLine)
		if (Buffer.byteLength(shown.join("\n")) > MAX_FOLLOW_UP_BYTES) {
			return []
		}
		// Credit only nonblank lines shown in this range.
		return [
			{
				path,
				source: shown.map((text, index) => {
					const line = startLine + index
					if (text.trim()) {
						evidence.seen.push({ path, line })
					}
					return [line, text]
				}),
			},
		]
	})
	// Expose compact local ids and preserve each merged location.
	const leads = leadGroups.map((relatedLeads, id) => {
		const primaryLead = relatedLeads[0]
		if (!primaryLead) {
			throw Error("Empty mechanism")
		}
		const { line, symbol, reason, subject, findingType, strength } = primaryLead
		return {
			id,
			line,
			symbol: isFileFindingType(findingType) ? "<module>" : symbol,
			reason,
			subject,
			findingType,
			strength,
			also: relatedLeads.slice(1).map((lead) => lead.line),
			...((primaryLead.peers ?? []).some((site) => site.path === path)
				? {
						relatedLines: relatedLeads.flatMap((lead) =>
							(lead.peers ?? []).filter((site) => site.path === path).map((site) => site.line),
						),
					}
				: {}),
		}
	})
	// Bound supplemental notes independently of the supplied leads and source.
	const facts = notes.get(path)?.facts
	const relevant =
		facts && JSON.stringify(facts).length > 16000
			? facts.filter((fact) =>
					group.some(
						(item) =>
							item.line === fact.line ||
							file.symbols.some(
								(symbol) => symbol.line === fact.line && symbol.name === item.symbol && symbol.endLine >= item.line,
							),
					),
				)
			: facts
	const fence = toToolResultFence(system.slice(system.lastIndexOf("\n") + 1), options.pass.nonce)
	return fence(
		JSON.stringify({
			leads,
			anchor,
			neighbors,
			followUp,
			...toCorrectionFields(input, leads[0]?.symbol, evidence, requested),
			references: cleanupReferences(input, visible, evidence),
			otherPaths,
			callers: linkedFiles.callers.slice(0, 12),
			callees: linkedFiles.callees.slice(0, 12),
			facts: relevant,
			context: options.fieldNotes,
		}),
	)
}

// Name the failed rules and the exact report that a correction asks for. A request for more lines needs neither, unless
// the lead starts again after a refused answer.
function toCorrectionFields(
	{ group, options, failedRules = [] }: Judgment,
	symbolName: string | undefined,
	evidence: AnalysisEvidence,
	requested: LineRange[] | undefined,
): Record<string, unknown> {
	const firstLead = group[0]
	if (!firstLead || (requested?.length !== 0 && !failedRules.length)) {
		return {}
	}
	const { path: leadFilePath, subject, findingType, line } = firstLead
	return {
		...toCorrection(failedRules),
		requiredReport: { filePath: leadFilePath, subject, findingType, line, symbolName },
		otherReportsAtAnchor: options.pass.findings.flatMap((finding) => {
			if (!evidence.seen.some((site) => site.path === finding.filePath && site.line === finding.focusLine)) {
				return []
			}
			const hasSharedSite = finding.qualityEvidence?.sites.some(
				(site) => site.path === leadFilePath && group.some((lead) => lead.line === site.line),
			)
			const { filePath, focusLine } = finding
			return hasSharedSite ? [{ filePath, focusLine, findingType: finding.findingType, subject: finding.subject }] : []
		}),
	}
}
