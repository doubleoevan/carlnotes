import type { CitedSite } from "./inspectionFindingReports"
import type { VerifiedInspectionFinding as Report } from "./verifyInspectionFinding"

/**
 * Returns the lines that a report itself cites, without those of the reports merged into it.
 */
export function primarySites(report: Pick<Report, "qualityEvidence">): CitedSite[] {
	return report.qualityEvidence?.sites.slice(0, report.qualityEvidence.primarySiteCount) ?? []
}

function siteKey(site: CitedSite): string {
	return JSON.stringify([site.path, site.line])
}

function focusKey(report: Report): string {
	return siteKey({ path: report.filePath, line: report.focusLine })
}

// Distinguish a single forwarding call from a second loop or dispatch at the caller.
function callsOperation(line: string, operation: Report): boolean {
	const operationName = operation.symbolName.split(/\.|::|#|->|\\/).at(-1)
	// Exclude fan-out and repeated work around the forwarded call.
	if (
		!operationName ||
		!/^\w+$/.test(operationName) ||
		/\b(?:for|while|map|flatMap|forEach|parallel|gather|pool|all|Select|WhenAll|async)\b/i.test(line)
	) {
		return false
	}
	// Match a method call or an explicit method reference.
	return new RegExp(`(?:\\.|->|::)\\s*${operationName}\\b(?:\\s*\\(|(?=\\s*[,)]))`).test(line)
}

// Require a shared relation at the collection query and the per-row dereference.
function sameRelation(access: string, query: string, owner: Report, caller: Report): boolean {
	if (!/\b(?:paginate|simplePaginate|cursorPaginate|page|query|limit)\s*\(/i.test(query)) {
		return false
	}
	const relation = /(?:->|\.)(\w+)(?:->|\.)\w+/.exec(access)?.[1]
	if (!relation) {
		return false
	}
	// Preserve independent relations on the same page.
	const word = new RegExp(`\\b${relation}\\b`, "i")
	return word.test(owner.fix) && word.test(caller.fix)
}

// Accept an explicitly cited read in the same method as the renderer.
function sameCollection(
	owner: Report,
	caller: Report,
	operation: string,
	reference: string,
	source: Map<string, string[]>,
): boolean {
	const cited = primarySites(owner).filter((site) => site.path === caller.filePath)
	if (cited.some((site) => site.line === caller.focusLine)) {
		return sameRelation(operation, reference, owner, caller)
	}
	// A serializer may receive the local result instead of running the query inline.
	const render = /\b(?:render|serialize)\(\s*(\w+)\s*\)/.exec(reference)
	// Match the serializer name as a whole symbol.
	if (
		!render?.[1] ||
		!owner.symbolName
			.split(/\.|::|#|->|\\/)
			.some((part) => /^\w+$/.test(part) && new RegExp(`\\b${part}\\.`).test(reference))
	) {
		return false
	}
	// Match the last assignment to the exact argument and require a verified citation there.
	const assignment = new RegExp(`^\\s*(?:const |let |var )?${render[1]}\\s*=`)
	const lines = source.get(caller.filePath) ?? []
	// Stop at the first assignment, including an unrelated reassignment.
	for (let line = caller.focusLine - 1; line >= caller.startLine; line--) {
		const code = lines[line - 1] ?? ""
		if (assignment.test(code)) {
			return cited.some((site) => site.line === line) && sameRelation(operation, code, owner, caller)
		}
	}
	return false
}

// Match a bare collection query declaration to the call that chooses the unbounded overload.
function isQueryDeclaration(line: string, report: Report): boolean {
	const queryName = report.symbolName.split(/\.|::|#|->|\\/).at(-1)
	return (
		!!queryName &&
		/^\w+$/.test(queryName) &&
		new RegExp(`^\\s*(?:public\\s+)?[\\w.]+<[^;()]+>\\s+${queryName}\\s*\\([^;()]*\\)\\s*;\\s*$`).test(line)
	)
}

// Verify both edges of a queued call and the exact worker named at dispatch.
function dispatchesWorker(line: string, owner: Report, caller: Report, source: Map<string, string[]>): boolean {
	const job = /\b(\w+)::dispatch\s*\(/.exec(line)?.[1]
	if (!job || /\b(for|foreach|while|map)\b/i.test(line)) {
		return false
	}
	// Verify the cited worker calls the same implementation.
	return primarySites(caller).some(({ path, line }) => {
		const call = source.get(path)?.[line - 1]
		return !!call && path.split("/").at(-1)?.split(".")[0] === job && callsOperation(call, owner)
	})
}

function isForwarded(owner: Report, caller: Report, source: Map<string, string[]>): boolean {
	const operation = source.get(owner.filePath)?.[owner.focusLine - 1]
	const reference = source.get(caller.filePath)?.[caller.focusLine - 1]
	if (!operation || !reference || owner.filePath === caller.filePath || owner.findingType !== caller.findingType) {
		return false
	}
	// Use only the original verified citations for this pair.
	const ownerSites = new Set(primarySites(owner).map(siteKey))
	const callerSites = new Set(primarySites(caller).map(siteKey))
	if (owner.findingType === "nPlusOneQuery") {
		return sameCollection(owner, caller, operation, reference, source)
	}
	// Match the query or dispatch at two original citations.
	if (ownerSites.intersection(callerSites).size < 2) {
		return false
	}
	// Distinguish an interface from its use.
	if (owner.findingType === "unboundedQuery") {
		if (isQueryDeclaration(reference, caller)) {
			return ownerSites.has(focusKey(caller)) && callsOperation(operation, caller)
		}
		return !isQueryDeclaration(operation, owner) && callsOperation(reference, owner)
	}
	// An enqueue can refer to a pool through a worker without itself launching the pool.
	if (owner.findingType !== "unboundedFanOut") {
		return false
	}
	return callsOperation(reference, owner) || dispatchesWorker(reference, owner, caller, source)
}

// Keep an ambiguous caller separate if its evidence points to multiple possible fixes.
export function forwardingOwners(reports: Report[], snapshot?: ReadonlyMap<string, string>): Map<Report, Report> {
	const owners = new Map<Report, Report>()
	if (!snapshot) {
		return owners
	}
	// Index only the cited parts of the snapshot.
	const candidates = new Map<string, Report[]>()
	const source = new Map<string, string[]>()
	// Index exact locations for just the reports that can span a caller and an operation.
	for (const report of reports) {
		if (!["unboundedFanOut", "unboundedQuery", "nPlusOneQuery"].includes(report.findingType)) {
			continue
		}
		candidates.getOrInsertComputed(focusKey(report), () => []).push(report)
		// Include cited workers even if the worker itself produced no additional report.
		for (const { path } of primarySites(report)) {
			source.getOrInsertComputed(path, () => snapshot.get(path)?.split("\n") ?? [])
		}
	}
	// Resolve explicit links before sorting, independent of report arrival order.
	for (const caller of reports) {
		const matches = primarySites(caller)
			.flatMap((site) => candidates.get(siteKey(site)) ?? [])
			.filter((owner) => isForwarded(owner, caller, source))
		// Admit only one owner for this exact operation.
		const [owner] = matches
		if (owner && matches.length === 1) {
			owners.set(caller, owner)
		}
	}
	return owners
}
