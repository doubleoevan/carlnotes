import { MAX_FINDING_FIX_CHARS } from "@carlnotes/contracts/inspectionFindings"
import { evidenceDigest } from "./inspectionFileNotes"
import { sameSecurityRepair, securityRepairPriority } from "./securityRepairs"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

type Report = VerifiedInspectionFinding
// Use the sites the verifier accepted. A location added through a prior merge cannot link another issue.
function cites(report: Report, target: Report): boolean {
	return (
		(report.filePath === target.filePath && report.focusLine === target.focusLine) ||
		!!report.qualityEvidence?.sites
			.slice(0, report.qualityEvidence.primarySiteCount)
			.some((site) => site.path === target.filePath && site.line === target.focusLine)
	)
}

// Require an identifier from the operation or the change, independently of the lines.
function sharedName(left: string, right: string): boolean {
	const names = (text: string): Set<string> =>
		new Set(text.match(/\b(?:[a-z][a-z\d]*[A-Z]\w+|[a-zA-Z]\w*_\w+|\w+\.\w+)\b/g))
	return !names(left).isDisjointFrom(names(right))
}

// A grouped naming change can already cover a documentation requirement or a vocabulary change.
function coversNaming(group: Report, other: Report, shared: number): boolean {
	if (group.filePath !== other.filePath || !cites(group, other)) {
		return false
	}
	const terms = [group.mechanism, other.mechanism]
	switch (other.findingType) {
		// Match the same comment and the operation it describes.
		case "staleDocumentation":
			return (
				shared >= 2 &&
				group.qualityEvidence?.namingEvidence === "contradiction" &&
				terms.every((text) => /\bcomment\b/i.test(text))
			)
		// Tie the documentation requirement to a named export.
		case "brokenWrittenRule":
			return (
				shared >= 2 &&
				terms.every((text) => /\b(?:documentation|doc(?:s|string)?|comments?)\b/i.test(text)) &&
				sharedName(group.mechanism, other.mechanism)
			)
		// Check that both explanations use the disputed identifier.
		case "undocumentedDomainVocabulary":
			return (
				sharedName(group.mechanism, other.mechanism) &&
				terms.every((text) => /\b(?:names?|terms?|naming|vocabulary|rename|glossary)\b/i.test(text))
			)
		// Leave unrelated work with the subject that reported it.
		default:
			return false
	}
}

function namedQueue(report: Report): string | undefined {
	return report.mechanism.match(/["'`]([^"'`\s]+)["'`]\s+(?:queue|worker|consumer)\b/i)?.[1]
}

// Bind an omitted metric to a literal worker registration on its verified focus line.
export function registeredQueueName(report: Report, snapshot?: ReadonlyMap<string, string>): string | undefined {
	if (report.findingType !== "unwatchedQueue") {
		return
	}
	const line = snapshot?.get(report.filePath)?.split("\n")[report.focusLine - 1]
	if (!line) {
		return namedQueue(report)
	}
	// A dynamic registration cannot identify the missing target by itself.
	const literal = /(?:\bnew\s+Worker\s*\(\s*|\btaskQueue\s*:\s*)["'\x60]([\w.-]+)["'\x60]/.exec(line)?.[1]
	return literal && namesTarget(report.mechanism, literal) ? literal : undefined
}

function namesTarget(text: string, target: string): boolean {
	return text.split(/[^\w.-]+/).some((word) => word.replace(/\.$/, "") === target)
}

// A registration and its omitted metric can describe the same capacity change.
function sameQueue(registration: Report, monitor: Report, target?: string): boolean {
	if (!cites(registration, monitor) || registration.filePath === monitor.filePath) {
		return false
	}
	// Identify the omitted queue without merging other registrations.
	const queue = target ?? namedQueue(registration)
	if (!queue || !namesTarget(monitor.mechanism, queue)) {
		return false
	}
	// Require the same named control and the same queue in both fixes when the code identifies the registration.
	const sameTarget = !!target && namesTarget(registration.fix, target) && namesTarget(monitor.fix, target)
	return (
		sharedName(registration.fix, monitor.fix) && (sameTarget || sharedName(registration.mechanism, monitor.mechanism))
	)
}

// Merge only when both fixes explicitly stop the same loop at its allowed number of paid turns.
function sameTurnLimit(deadline: Report, spend: Report): boolean {
	if (deadline.findingType !== "modelCallWithoutDeadline" || spend.findingType !== "unboundedModelSpend") {
		return false
	}
	// Require both controls on the same model dispatch.
	if (
		deadline.filePath !== spend.filePath ||
		deadline.symbolName !== spend.symbolName ||
		deadline.focusLine !== spend.focusLine
	) {
		return false
	}
	// Keep per-call timeouts and independent spend limits separate, even on the same dispatch.
	const loop = /\b(?:loops?|turns?|iterations?|passes)\b/i
	const hardStop =
		/\b(?:turn|step|iteration|attempt) (?:cap|limit|budget|bound)|\b(?:maximum|max) (?:number of |of [\w-]+ )?(?:turns|steps|iterations|passes)\b/i
	// Check for an enforceable limit on paid iterations in the cost repair too.
	const paidStop = /\b(?:stop|end|break|exit|limit|cap)\b[^.\n]{0,70}\b(?:turns|steps|iterations|passes|attempts)\b/i
	// A hard limit on how many requests the reservation covers also bounds the loop.
	const requestCount = /\bhard (?:request|call|attempt) (?:limit|cap)\b/i
	if (!loop.test(deadline.mechanism) || !loop.test(spend.mechanism)) {
		return false
	}
	// Retain distinct fixes whenever either bound is missing.
	return (
		hardStop.test(deadline.fix) &&
		(paidStop.test(spend.fix) || requestCount.test(spend.fix)) &&
		/\b(?:reserv\w*|budget|allowance|paid)\b/i.test(spend.fix) &&
		combinedLimitFix(deadline, spend).length <= MAX_FINDING_FIX_CHARS
	)
}

// A page limit can also cap parallel work. Require the same operation and an explicit common bound.
export function hasSharedLimit(primary: Report, related: Report): boolean {
	if (sameTurnLimit(primary, related)) {
		return true
	}
	if (primary.findingType !== "unboundedFanOut" || related.findingType !== "unboundedQuery") {
		return false
	}
	// A shared caller or file is insufficient. Each verified excerpt must include both operations.
	if (
		primary.filePath !== related.filePath ||
		primary.symbolName !== related.symbolName ||
		primary.symbolName === "<module>"
	) {
		return false
	}
	// Reject independent reads and dispatches in the same symbol.
	if (
		primary.startLine > related.focusLine ||
		primary.endLine < related.focusLine ||
		related.startLine > primary.focusLine ||
		related.endLine < primary.focusLine
	) {
		return false
	}
	// Require explicit backpressure. Reading pages alone still permits unbounded parallel dispatch.
	const serialPages = /\b(?:each (?:batch|page)[^.]*before|one (?:batch|page) at a time)\b/i
	// Require the page size to bound concurrent work too.
	const capsConcurrency =
		/\b(?:caps?|limits?|bounds?)\b[^.]{0,65}\b(?:concurrent|parallel|concurrency|in.flight|gathered|simultaneous)\b/i
	// Keep both actions intact when combining them.
	return (
		serialPages.test(related.fix) &&
		capsConcurrency.test(related.fix) &&
		combinedLimitFix(primary, related).length <= MAX_FINDING_FIX_CHARS
	)
}

// Carry both consequences and actions into guidance without clipping a separate obligation.
export function combinedLimitFix(primary: Report, related: Report): string {
	const full = [primary.fix, related.mechanism, related.fix].join("\n")
	if (full.length <= MAX_FINDING_FIX_CHARS) {
		return full
	}
	// Keep both instructions intact. State the common consequence once when the two explanations overlap.
	const impact =
		related.findingType === "unboundedModelSpend"
			? "Unbounded turns can exhaust the spending allowance."
			: "Unbounded reads can overload the workers."
	return [primary.fix, impact, related.fix].join("\n")
}

// Prefer a grouped owner over a symptom even when the symptom was reported first.
export function repairPriority(report: Report, queue?: string): number {
	if (report.findingType === "moduleNamingAndComments") {
		return 0
	}
	if (report.findingType === "unwatchedQueue" && queue) {
		return 1
	}
	// Prefer the underlying operation over its registration.
	const securityPriority = securityRepairPriority(report)
	if (securityPriority !== undefined) {
		return securityPriority
	}
	// Rank the whole job before the effects of an unbounded loop.
	return report.findingType === "modelCallWithoutDeadline" ||
		report.findingType === "unboundedFanOut" ||
		report.findingType === "nPlusOneQuery" ||
		report.findingType === "brokenWrittenRule"
		? 1
		: 2
}

// A pair of mirrored clone reports must name exactly the same original examples.
function hasSameCloneSites(first: Report, second: Report): boolean {
	if (!cites(first, second) || !cites(second, first)) {
		return false
	}
	// Include the primary line even when the verifier lists only supporting places.
	const locations = (report: Report): Set<string> => {
		const original = report.qualityEvidence?.sites.slice(0, report.qualityEvidence.primarySiteCount) ?? []
		const sites = [...original, { path: report.filePath, line: report.focusLine }]
		return new Set(sites.map((site) => JSON.stringify([site.path, site.line])))
	}
	// Never let an unrelated third example disappear.
	const firstSites = locations(first)
	const secondSites = locations(second)
	return firstSites.size > 1 && firstSites.size === secondSites.size && firstSites.isSubsetOf(secondSites)
}

export function sameInspectionRepair(primary: Report, other: Report, shared: number, queue?: string): boolean {
	if (primary.fingerprint === other.fingerprint && primary.focusLine === other.focusLine) {
		return true
	}
	// Require the specific evidence for each ownership boundary.
	switch (primary.findingType) {
		case "insecureDirectObjectReference":
		case "permissiveCors":
		case "missingAuthorization":
		case "serverSideRequestForgery":
			return sameSecurityRepair(primary, other)
		// Require the same paid loop or page bound.
		case "modelCallWithoutDeadline":
		case "unboundedFanOut":
			return hasSharedLimit(primary, other)
		case "duplicateLogic":
			return other.findingType === "duplicateLogic" && shared >= 2 && hasSameCloneSites(primary, other)
		case "moduleNamingAndComments":
			return coversNaming(primary, other, shared)
		// Check the same named requirement and its conflicting implementation.
		case "brokenWrittenRule":
			return (
				other.findingType === "inconsistentOperation" &&
				shared >= 2 &&
				cites(primary, other) &&
				sharedName(primary.mechanism, other.mechanism) &&
				[primary.mechanism, other.mechanism].every((text) => /\b(?:required?|requires|must|prescribed)\b/i.test(text))
			)
		// Require reciprocal citations between a repeated component and its request.
		case "nPlusOneQuery":
			return (
				other.findingType === "sequentialPageRequests" &&
				shared >= 2 &&
				cites(primary, other) &&
				cites(other, primary) &&
				// Check that both descriptions identify the same repeated request.
				primary.filePath !== other.filePath &&
				sharedName(primary.mechanism, other.mechanism) &&
				[primary.mechanism, other.mechanism].every((text) => /\b(?:each|every|per)\b/i.test(text))
			)
		// Distinguish missing metrics from independent worker registrations.
		case "unwatchedQueue":
			return (
				other.findingType === "unwatchedQueue" &&
				shared >= 2 &&
				(sameQueue(primary, other, queue) || (!queue && sameQueue(other, primary)))
			)
		// Keep every other mechanism separate.
		default:
			return false
	}
}

// Keep the established fingerprint for a single operation. Separate independent occurrences in one symbol.
export function separateRepairSites(reports: Report[]): Report[] {
	const firstLine = new Map<string, number>()
	return reports.map((report) => {
		const { fingerprint, focusLine } = report
		// Preserve distinct operations when a function registers multiple consumers.
		const first = firstLine.getOrInsertComputed(fingerprint, () => focusLine)
		if (first === focusLine) {
			return report
		}
		return { ...report, fingerprint: evidenceDigest([fingerprint, focusLine]) }
	})
}
