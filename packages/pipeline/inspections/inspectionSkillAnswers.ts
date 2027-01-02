import { inspectionFindingSeverities, MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionPackageChange } from "@carlnotes/contracts/inspectionPackageChanges"
import { type InspectionSkillEntry, mergeSkillEntries } from "@carlnotes/contracts/inspectionSkills"
import { z } from "zod"
import { withoutCodeFence } from "./codeFence"
import type { InspectionFinderOptions } from "./inspectionFinderOptions"
import { toFileLines } from "./inspectionFindingFingerprint"
import { verifyFindingLocations } from "./inspectionFindingLocations"
import type { ReviewFile, ReviewGroup, SkillPair } from "./inspectionSkillPlan"
import { toVersionRules } from "./packageVersions"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"

const site = z.object({
	line: z.int().positive(),
	quote: z.string().trim().min(1),
	symbolName: z.string().min(1),
	report: z.unknown().optional(),
	installedIssue: z.unknown().optional(),
})
const affected = z.object({
	file: z.int().nonnegative(),
	entry: z.int().nonnegative(),
	reason: z.string().trim().min(3),
	sites: z.array(site).min(1),
})
const reply = z.object({ answers: z.array(z.string()), affected: z.array(affected) })
type Place = InspectionPackageChange["packageCallSites"][number]
type CheckedRead = { name: string; input: unknown; digest: string }
// Represent an unfinished pair by the absence of an answer.
type SkillAnswer = (
	| { outcome: "affected"; sites: Place[]; findings: VerifiedInspectionFinding[] }
	| { outcome: "unaffected" | "unused" }
) & { reads?: CheckedRead[]; commit?: string }
export type SkillAnswers = Record<string, SkillAnswer>

/**
 * Returns the stored answer of a pair, even if the previous release stored the answer.
 */
export function findSkillAnswer(
	skillAnswers: SkillAnswers | undefined,
	{ key, formerPairKeys = [] }: Pick<SkillPair, "key" | "formerPairKeys">,
): SkillAnswer | undefined {
	const storedPairKey = [key, ...formerPairKeys].find((pairKey) => skillAnswers?.[pairKey])
	return storedPairKey === undefined ? undefined : skillAnswers?.[storedPairKey]
}

type Evidence = Pick<InspectionFinderOptions, "inspectionKind" | "snapshotFiles" | "sourceRead">

// Never let an entry replace an ordinary report or change the evidence that decides its severity.
export function addSkillFinding(findings: VerifiedInspectionFinding[], candidate: VerifiedInspectionFinding) {
	const existing = findings.find(
		(finding) =>
			finding.fingerprint === candidate.fingerprint ||
			(finding.filePath === candidate.filePath &&
				finding.focusLine === candidate.focusLine &&
				finding.findingType === candidate.findingType &&
				finding.subject === candidate.subject),
	)
	if (!existing) {
		findings.push({ ...candidate, fromSkill: true })
		return
	}
	// A shared module fingerprint cannot donate a fix to an unrelated operation.
	if (
		existing.filePath !== candidate.filePath ||
		existing.focusLine !== candidate.focusLine ||
		existing.subject !== candidate.subject
	) {
		return
	}
	// Keep the stronger severity.
	if (
		inspectionFindingSeverities.indexOf(candidate.severity) < inspectionFindingSeverities.indexOf(existing.severity)
	) {
		existing.severity = candidate.severity
	}
	// Preserve attribution from earlier verified fixes.
	if (candidate.skillEntries?.length) {
		existing.skillEntries = mergeSkillEntries(existing.skillEntries, candidate.skillEntries)
	}
}

// Match the quoted operation against exactly the masked file the model saw.
function verifySite(
	options: Evidence,
	file: ReviewFile,
	pair: SkillPair,
	place: z.infer<typeof site>,
	mapFilesByPath: ReadonlyMap<string, Evidence["sourceRead"]["map"]["files"][number]>,
) {
	const { line, quote } = place
	const source = toFileLines(file.text)[line - 1]?.trim()
	if (!source || source !== quote || /^(\/\/|\/\*|#\s|\*)/.test(source)) {
		return
	}
	// Verify a named receiver separately from a top-level callback registered on that receiver.
	const symbolName = siteSymbol(pair, place, mapFilesByPath.get(file.path))
	const report = operationReport(pair.target ? { ...place, report: place.installedIssue } : place, symbolName)
	// Bind the location to the same file as its quote.
	const location = { filePath: file.path, symbolName, focusLine: line, startLine: line, endLine: line }
	const site: Place = { filePath: file.path, symbolName, line, api: pair.reference.api }
	if (pair.target) {
		// A migration cites a real line but cannot publish a current issue.
		const check = verifyFindingLocations({
			snapshotFiles: options.snapshotFiles,
			mapFilesByPath,
			findingType: "reviewPackageChange",
			report: {
				...location,
				mechanism: pair.reference.why,
				fix: pair.reference.fix,
				findingType: "reviewPackageChange",
				subject: "stackHealth",
				severity: "low",
				impact: "low",
				fixEffort: "small",
				isOnHotPath: false,
			},
		})
		if ("reason" in check || place.report !== undefined) {
			return
		}
		if (place.installedIssue === undefined) {
			return { site, finding: undefined }
		}
	}
	// Require current reports to pass the existing kind, subject, evidence and location checks.
	return verifyCurrentSite(options, site, pair, report, mapFilesByPath)
}

function verifyCurrentSite(
	options: Evidence,
	site: Place,
	pair: SkillPair,
	report: unknown,
	mapFilesByPath: Parameters<typeof verifySite>[4],
) {
	const { filePath, symbolName, line } = site
	const verified = verifyInspectionFinding({
		inspectionKind: options.inspectionKind,
		report,
		snapshotFiles: options.snapshotFiles,
		mapFilesByPath,
		sourceCandidates: options.sourceRead.candidates,
	})
	if (verified.status !== "verified") {
		return
	}
	// Reject a report that points at another operation.
	const finding = verified.inspectionFinding
	if (finding.filePath !== filePath || finding.focusLine !== line || finding.symbolName !== symbolName) {
		return
	}
	if (options.inspectionKind === "upgrades") {
		if (finding.findingType !== "reviewPackageChange" || finding.subject !== "stackHealth") {
			return
		}
		// Keep separate operations on a module apart from the declaration's ordinary action.
		finding.fingerprint = skillIssueFingerprint(finding.fingerprint, pair.reference, line)
	}
	const reference = pair.target ? { ...pair.reference, migrationTarget: pair.target } : pair.reference
	return { site, finding: { ...finding, skillEntries: [reference] } }
}

function skillIssueFingerprint(original: string, reference: InspectionSkillEntry, line: number) {
	return new Bun.CryptoHasher("sha256")
		.update(JSON.stringify([original, reference.registry, reference.packageName, reference.id, line]))
		.digest("hex")
}

export function settleSkillAnswers(text: string, group: ReviewGroup, options: Evidence): SkillAnswers {
	const answers: SkillAnswers = {}
	const result = parseAnswers(text, group)
	if (!result) {
		return answers
	}
	// Index source symbols once for the group.
	const { affected, answers: rows } = result.data
	const mapFiles = new Map(options.sourceRead.map.files.map((file) => [file.path, file]))
	for (const [fileIndex, file] of group.files.entries()) {
		const row = rows[fileIndex]
		if (!row || row.length !== file.pairs.length) {
			continue
		}
		// Match each entry to one position in the file answer.
		for (const [entry, pair] of file.pairs.entries()) {
			// Ignore missing, duplicated, contradictory and unfinished outcomes.
			const claims = affected.filter((item) => item.file === fileIndex && item.entry === entry)
			const answer = verifyPair(row[entry], claims, options, file, pair, mapFiles)
			if (answer) {
				// Reuse one outcome only for equivalent bindings.
				for (const use of [pair, ...(pair.shared ?? [])]) {
					answers[use.key] = { ...answer, commit: use.reference.commit }
				}
			}
		}
	}
	return answers
}

// Keep a completed negative distinct from an unfinished or unverified migration site.
export function applySkillAnswers(pairs: SkillPair[], answers: SkillAnswers, findings: VerifiedInspectionFinding[]) {
	const actions = new Set(pairs.flatMap((pair) => pair.actions))
	for (const action of actions) {
		action.migrationEntries = []
	}
	// Replay completed answers in publication order.
	for (const pair of pairs) {
		const answer = answers[pair.key]
		if (answer?.outcome === "affected") {
			for (const candidate of answer.findings) {
				addSkillFinding(findings, candidate)
			}
		}
		// Attach evidence separately to each target.
		for (const action of pair.actions) {
			addMigrationEvidence(action, pair, answer)
		}
	}
	// Present crossed releases in the registry's order even when newer advice was reviewed first.
	for (const action of actions) {
		const { compareVersions } = toVersionRules(action.ecosystem ?? "npm")
		action.migrationEntries?.sort((first, second) =>
			compareVersions(first.range.slice(2).split(" <")[0] ?? "", second.range.slice(2).split(" <")[0] ?? ""),
		)
	}
}

function verifyPair(
	outcome: string | undefined,
	claims: z.infer<typeof affected>[],
	options: Evidence,
	file: ReviewFile,
	pair: SkillPair,
	mapFiles: Parameters<typeof verifySite>[4],
): SkillAnswer | undefined {
	let answer: SkillAnswer | undefined
	if (outcome === "N" && !claims.length) {
		answer = { outcome: "unaffected" }
	}
	// Require a single claim with verified sites.
	if (outcome === "A" && claims.length === 1 && claims[0]) {
		const verified = claims[0].sites.map((place) => verifySite(options, file, pair, place, mapFiles))
		if (verified.every((item) => !!item)) {
			answer = {
				outcome: "affected",
				sites: verified.map((item) => item.site),
				findings: verified.flatMap((item) => (item.finding ? [item.finding] : [])),
			}
		}
	}

	return answer
}

function addMigrationEvidence(action: InspectionPackageChange, pair: SkillPair, answer?: SkillAnswer): void {
	action.migrationEntries ??= []
	const entries = action.migrationEntries
	let entry = entries.find((row) => row.revision === pair.reference.revision)
	if (!entry) {
		entry = { ...pair.reference, complete: true, sites: [] }
		entries.push(entry)
	}
	// Include intermediate releases and keep each action's own sites.
	action.isPackageMigrationPlanRequired = true
	entry.complete &&= !!answer
	if (answer?.outcome === "affected") {
		// Keep each location once per migration.
		for (const site of answer.sites) {
			if (!entry.sites.some((other) => other.filePath === site.filePath && other.line === site.line)) {
				entry.sites.push(site)
			}
		}
	}
}

function parseAnswers(text: string, group: ReviewGroup) {
	let parsed: unknown
	try {
		parsed = JSON.parse(withoutCodeFence(text))
	} catch {
		return
	}
	// Reject malformed rows before reading their positions.
	const result = reply.safeParse(parsed)
	if (!result.success || result.data.answers.length !== group.files.length) {
		return
	}
	if (result.data.affected.some((claim) => !group.files[claim.file]?.pairs[claim.entry])) {
		return
	}

	return result
}

// A one-line receiver declaration does not enclose its later top-level handler registration.
function siteSymbol(
	pair: SkillPair,
	place: z.infer<typeof site>,
	mapped: Evidence["sourceRead"]["map"]["files"][number] | undefined,
): string {
	const { line, symbolName } = place
	if (!mapped || !pair.receivers?.length) {
		return symbolName
	}
	// Require exactly one receiver declaration.
	const declarations = mapped.symbols.filter((symbol) => symbol.name === symbolName)
	const only = declarations[0]
	if (!only || declarations.length !== 1 || only.line !== only.endLine || only.endLine >= line) {
		return symbolName
	}
	// Reject a receiver inside an unrelated mapped function or after a closed statement.
	if (mapped.symbols.some((symbol) => symbol.line <= line && symbol.endLine >= line)) {
		return symbolName
	}
	// Require the parser to attribute this line to the named receiver's top-level call.
	const calls = pair.receivers.filter(([, start, end]) => start <= line && line <= end)
	return calls.length === 1 && calls[0]?.[0] === symbolName ? MODULE_SYMBOL_NAME : symbolName
}

function operationReport(place: z.infer<typeof site>, symbolName: string): unknown {
	const { report } = place
	if (!report || typeof report !== "object" || !("symbolName" in report)) {
		return report
	}
	// Bind the report to the same receiver as the quote.
	if (report.symbolName !== place.symbolName) {
		return
	}
	return { ...report, symbolName }
}
