import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import type { CitedSite } from "./inspectionFindingReports"
import type { RecheckableInspectionFinding } from "./recheckInspectionFindings"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

type Report = VerifiedInspectionFinding

// Keep the operation ahead of its registration and prefer the specific ownership check.
export function securityRepairPriority(report: Report): number | undefined {
	switch (report.findingType) {
		case "insecureDirectObjectReference":
			return 0
		// Prefer a named operation when both reports cite the same fix.
		case "permissiveCors":
		case "serverSideRequestForgery":
		case "missingAuthorization":
			return report.symbolName === "<module>" ? 2 : 1
		default:
			return undefined
	}
}

// Exclude control lines and citations inherited from an earlier merge.
function originalPath(report: Report): CitedSite[] {
	const evidence = report.qualityEvidence
	const count = evidence?.pathSiteCount ?? report.affectedSites ?? 0
	return evidence?.sites.slice(0, count) ?? []
}

function includesFocusLine(path: CitedSite[], report: Report): boolean {
	return path.some((site) => site.path === report.filePath && site.line === report.focusLine)
}

// Require verified overlap on the path itself. Sharing middleware or controls is insufficient.
function sharesPathEvidence(first: CitedSite[], second: CitedSite[]): boolean {
	const locations = new Set(first.map(({ path, line }) => JSON.stringify([path, line])))
	return second.filter(({ path, line }) => locations.has(JSON.stringify([path, line]))).length >= 3
}

function sameOwnershipCheck(
	operation: Pick<Report, "filePath" | "symbolName" | "focusLine" | "fix">,
	related: Report,
): boolean {
	const sameOperation =
		operation.filePath === related.filePath &&
		operation.focusLine === related.focusLine &&
		operation.symbolName === related.symbolName
	// Match an object lookup only when both remedies restrict it to its owner.
	return (
		related.findingType === "missingAuthorization" &&
		sameOperation &&
		!/\b(?:roles?|admin(?:istrator)?s?|privileges?)\b/i.test(related.fix) &&
		[operation, related].every(({ fix }) => /\b(?:owner|ownership|tenant|account)\b/i.test(fix))
	)
}

function sameRouteCheck(operation: Report, related: Report, path: CitedSite[]): boolean {
	if (related.findingType !== "missingAuthorization" || !includesFocusLine(originalPath(operation), related)) {
		return false
	}
	// Require two hops within the same handler and the same required privilege.
	const handlerSites = path.filter(
		(site) => site.path === operation.filePath && site.line >= operation.startLine && site.line <= operation.endLine,
	)
	const sameRole = [operation, related].every(
		({ fix }) => /\badmins?\b|\badministrators?\b/i.test(fix) && /\broles?\b/i.test(fix),
	)
	return handlerSites.length >= 2 && sameRole
}

function sameOriginCheck(operation: Report, related: Report): boolean {
	if (related.findingType !== "permissiveCors" && related.findingType !== "crossSiteRequestForgery") {
		return false
	}
	// An absent token check needs a separate fix even when the route shares an origin policy.
	const exposesToken = [operation, related].every(
		({ mechanism, fix }) =>
			/\borigins?\b/i.test(mechanism) &&
			/\b(?:token|cookies?|session)\b/i.test(mechanism) &&
			/\borigins?\b/i.test(fix) &&
			/\b(?:allowlist|list|trusted|exact match)\b/i.test(fix),
	)
	return (
		exposesToken &&
		!/\b(?:missing|absent|no)\b[^.]{0,35}\b(?:csrf|token) (?:check|validation)\b/i.test(related.mechanism)
	)
}

// Join a route and the operation it reaches only for the same demonstrated repair.
export function sameSecurityRepair(operation: Report, related: Report): boolean {
	const path = originalPath(operation)
	const relatedPath = originalPath(related)
	if (!sharesPathEvidence(path, relatedPath)) {
		return false
	}
	// Compare ownership at the resource rather than the route.
	if (operation.findingType === "insecureDirectObjectReference") {
		return sameOwnershipCheck(operation, related)
	}
	// Require an identified operation outside the route registration.
	if (
		operation.filePath === related.filePath ||
		operation.symbolName === "<module>" ||
		related.symbolName !== "<module>"
	) {
		return false
	}
	// Match the route to the handler that enforces access.
	if (operation.findingType === "missingAuthorization") {
		return sameRouteCheck(operation, related, relatedPath)
	}
	// Require reciprocal path evidence before merging a policy or an outbound request.
	if (!includesFocusLine(path, related) || !includesFocusLine(relatedPath, operation)) {
		return false
	}
	if (operation.findingType === "permissiveCors") {
		return sameOriginCheck(operation, related)
	}
	// Check both the destination and redirects at the shared network sink.
	return (
		operation.findingType === "serverSideRequestForgery" &&
		related.findingType === operation.findingType &&
		[operation, related].every(
			({ fix }) => /\b(?:address(?:es)?|hosts?|dns)\b/i.test(fix) && /\bredirect\w*/i.test(fix),
		)
	)
}

// Match a confirmed object lookup to a new report about the same missing ownership check.
export function matchCheckedOwnership(
	reports: Report[],
	stored: RecheckableInspectionFinding[],
	results: Record<string, InspectionRecheckResult>,
	snapshot: ReadonlyMap<string, string>,
): Report[] {
	const claimed = new Set(reports.map((report) => report.fingerprint))
	const eligible = stored.filter((storedFinding) => {
		const recheck = results[storedFinding.id]
		// Never infer a continuing issue from an absent or truncated recheck.
		return (
			storedFinding.findingType === "insecureDirectObjectReference" &&
			recheck?.mechanismStatus === "present" &&
			!recheck.isCut &&
			!claimed.has(storedFinding.fingerprint)
		)
	})
	// Leave ordinary reports alone when no stored lookup survived recheck.
	if (!eligible.length) {
		return reports
	}
	// Keep every independently reported role check and every ambiguous match.
	return reports.map((report) => {
		if (report.findingType !== "missingAuthorization" || report.evidenceDigest) {
			return report
		}
		// Require one prior finding at that exact operation.
		const matches = eligible.filter((storedFinding) => sameCheckedLookup(storedFinding, report))
		const [lookup] = matches
		if (!lookup || matches.length !== 1 || claimed.has(lookup.fingerprint)) {
			return report
		}
		// Carry every accessible citation without granting new path evidence to the fresh verdict.
		claimed.add(lookup.fingerprint)
		const reportedSites = report.qualityEvidence?.sites ?? []
		const earlier = lookup.qualityEvidence?.sites ?? []
		const retained = earlier.filter((site) => snapshot.get(site.path)?.split("\n")[site.line - 1]?.trim())
		const sites = [
			...new Map(
				[...reportedSites, ...retained].map((site) => [JSON.stringify([site.path, site.line]), site]),
			).values(),
		]
		// Keep the more specific, rechecked identity and retire the current interim fingerprint.
		return {
			...report,
			findingType: lookup.findingType,
			fingerprint: lookup.fingerprint,
			mergedFingerprints: [...new Set([...(report.mergedFingerprints ?? []), report.fingerprint])],
			affectedSites: sites.length,
			// Keep the original scope of evidence available to later comparisons.
			qualityEvidence: { ...report.qualityEvidence, sites, primarySiteCount: reportedSites.length },
		}
	})
}

export function sameCheckedLookup(storedFinding: RecheckableInspectionFinding, report: Report): boolean {
	if (!storedFinding.fix || !storedFinding.focusLine || !storedFinding.qualityEvidence?.pathSiteCount) {
		return false
	}
	// Require the original verified path, independent of controls, rechecks or prior merges.
	const operation = {
		filePath: storedFinding.filePath,
		symbolName: storedFinding.symbolName,
		focusLine: storedFinding.focusLine,
		fix: storedFinding.fix,
	}
	const path = storedFinding.qualityEvidence.sites.slice(0, storedFinding.qualityEvidence.pathSiteCount)
	return sharesPathEvidence(path, originalPath(report)) && sameOwnershipCheck(operation, report)
}
