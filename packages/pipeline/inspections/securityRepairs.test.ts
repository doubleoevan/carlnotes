import { expect, test } from "bun:test"
import { FINDING_TYPE_SUBJECTS, type InspectionFindingType } from "@carlnotes/contracts/inspections"
import { toReport } from "./inspectionFindingChangeTestFixtures"
import type { CitedSite } from "./inspectionFindingReports"
import { mergeInspectionEvidence } from "./mergeInspectionEvidence"
import { matchCheckedOwnership } from "./securityRepairs"
import type { VerifiedInspectionFinding } from "./verifyInspectionFinding"

const entry = { path: "web.ts", line: 3 }
const dispatch = { path: "web.ts", line: 5 }
const start = { path: "permission.ts", line: 2 }
const operation = { path: "permission.ts", line: 3 }
const result = { path: "permission.ts", line: 5 }

function report(
	findingType: InspectionFindingType,
	site: CitedSite,
	path: CitedSite[],
	fix: string,
	mechanism = "Check the origin of the session token.",
): VerifiedInspectionFinding {
	const sites = [site, ...path]
	return toReport({
		filePath: site.path,
		symbolName: site.path === entry.path ? "<module>" : "applyPolicy",
		startLine: 2,
		endLine: 7,
		focusLine: site.line,
		findingType,
		subject: FINDING_TYPE_SUBJECTS[findingType],
		mechanism,
		fix,
		affectedSites: sites.length,
		qualityEvidence: { sites, pathSiteCount: sites.length },
	})
}

test("require the same account check at the same object lookup", () => {
	const fix = "Limit the lookup to the owner account."
	const path = [entry, dispatch, result]
	const lookup = report("insecureDirectObjectReference", operation, path, fix)
	const authorization = report("missingAuthorization", operation, path, fix)
	expect(mergeInspectionEvidence([authorization, lookup], [], true).map((finding) => finding.findingType)).toEqual([
		lookup.findingType,
	])
	// A role check can still be missing after the lookup respects ownership.
	expect(
		mergeInspectionEvidence([lookup, { ...authorization, fix: "Require the manager role." }], [], true),
	).toHaveLength(2)
	expect(mergeInspectionEvidence([lookup, authorization], [], false)).toHaveLength(2)
})

test("require matching path hops through the handler rather than shared controls", () => {
	const fix = "Require the admin role."
	const handler = report("missingAuthorization", operation, [entry, start, result], fix)
	const mount = report("missingAuthorization", entry, [start, dispatch, result], fix)
	const merged = mergeInspectionEvidence([mount, handler], [], true)
	expect(merged).toHaveLength(1)
	expect(merged[0]?.qualityEvidence?.sites).toEqual(expect.arrayContaining([entry, dispatch, start, operation, result]))
	// Prevent controls from counting as evidence of the same operation.
	const other = { ...mount, qualityEvidence: { sites: [entry, start, dispatch, result], pathSiteCount: 2 } }
	expect(mergeInspectionEvidence([other, handler], [], true)).toHaveLength(2)
})

test("require reciprocal evidence for the same destination and redirect control", () => {
	const fix = "Check the host before each redirect."
	const sink = report("serverSideRequestForgery", operation, [entry, dispatch, result], fix)
	const caller = report("serverSideRequestForgery", dispatch, [entry, operation, start], fix)
	expect(mergeInspectionEvidence([caller, sink], [], true).map((finding) => finding.focusLine)).toEqual([
		operation.line,
	])
	// Keep another sink independent.
	const separate = report("serverSideRequestForgery", dispatch, [entry, start, result], fix)
	expect(mergeInspectionEvidence([separate, sink], [], true)).toHaveLength(2)
})

test("distinguish origin disclosure from a missing token check on the same route", () => {
	const fix = "Restrict the origins to a trusted list."
	const policy = report("permissiveCors", operation, [entry, dispatch, result], fix)
	const read = report("crossSiteRequestForgery", dispatch, [entry, operation, start], fix)
	expect(mergeInspectionEvidence([read, policy], [], true).map((finding) => finding.findingType)).toEqual([
		policy.findingType,
	])
	// Keep an independent token check even on the same paths.
	const missing = { ...read, mechanism: "There is no token check even on the trusted origin." }
	expect(mergeInspectionEvidence([missing, policy], [], true)).toHaveLength(2)
})

test("match a new authorization report only to a confirmed ownership check on the same operation", () => {
	const path = [entry, dispatch, result]
	const fix = "Restrict the query to the session account."
	const prior = {
		...report("insecureDirectObjectReference", operation, [...path, start], fix),
		id: "old",
		fingerprint: "existing",
		status: "open" as const,
	}
	const fresh = { ...report("missingAuthorization", operation, path, fix), fingerprint: "incoming" }
	const source = new Map([[operation.path, "first\nvalidate()\nfind()\nreturn\nserialize()"]])
	const verified = { mechanismStatus: "present" as const, isCut: false }
	// Keep the specific identity and all of the visible evidence.
	const merged = matchCheckedOwnership([fresh], [prior], { old: verified }, source)
	expect(merged[0]).toMatchObject({
		fingerprint: prior.fingerprint,
		findingType: prior.findingType,
		mergedFingerprints: [fresh.fingerprint],
	})
	expect(merged[0]?.qualityEvidence?.sites).toContainEqual(start)
	expect(matchCheckedOwnership(merged, [prior], { old: verified }, source)).toEqual(merged)
	// Preserve incomplete, unrelated and independently fixed findings.
	for (const result of [
		{ ...verified, isCut: true },
		{ ...verified, mechanismStatus: "absent" as const },
	]) {
		expect(matchCheckedOwnership([fresh], [prior], { old: result }, source)).toEqual([fresh])
	}
	const role = { ...fresh, fix: "Require the bookkeeper role on this account." }
	expect(matchCheckedOwnership([role], [prior], { old: verified }, source)).toEqual([role])
	expect(matchCheckedOwnership([fresh], [{ ...prior, focusLine: 4 }], { old: verified }, source)).toEqual([fresh])
})
