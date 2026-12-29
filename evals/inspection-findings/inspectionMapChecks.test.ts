import { expect, test } from "bun:test"
import { collectInspectionFindingCandidates } from "@carlnotes/pipeline/inspections/inspectionCandidates"
import { toFindingPass } from "@carlnotes/pipeline/inspections/inspectionFindingPrompts"
import type { InspectionFindingCandidate } from "@carlnotes/pipeline/inspections/inspectionStaticChecks"
import { readSnapshotSource } from "@carlnotes/pipeline/inspections/readAvailableSource"
import { refuseRequests, toTestInspectionFinding } from "./inspectionEvalTestFixtures"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import { loadNamedFixture } from "./inspectionFixtures"

// exercise the production map on the selected local fixture
async function fixtureCandidates(name: string): Promise<InspectionFindingCandidate[]> {
	const { snapshotFiles, labels } = await loadNamedFixture(name)
	const inspectionKind = labels.inspectionKind ?? "performance"
	const sourceRead = await readSnapshotSource({ snapshotFiles, inspectionKind })
	expect(sourceRead.unreadPaths).toEqual([])
	const bySubject = await collectInspectionFindingCandidates({
		findingPass: toFindingPass(inspectionKind),
		snapshotFiles,
		sourceRead,
	})
	return [...bySubject.values()].flat()
}

test("supply selected peers and applicable guides to the Quality subjects", async () => {
	const requests = refuseRequests()
	const qualityCandidates = await fixtureCandidates("quality-store")
	expect(qualityCandidates).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				path: "checkout/amount.ts",
				matchingFilePath: "invoice/amount.ts",
				subject: "duplication",
			}),
			expect.objectContaining({
				path: "audit/returns.ts",
				matchingFilePath: "AGENTS.md",
				matchingStartLine: 6,
				subject: "conventions",
			}),
			expect.objectContaining({
				path: "library/browse.ts",
				matchingFilePath: "library/search.ts",
				subject: "agentReadiness",
			}),
			expect.objectContaining({ path: "adapters/web.ts", subject: "consistency" }),
		]),
	)
	// check the matching calculation and cancellation rule in Go
	const goQualityCandidates = await fixtureCandidates("freight-gateway/quality")
	expect(goQualityCandidates).toContainEqual(
		expect.objectContaining({ path: "gateway/shipments/weight.go", matchingFilePath: "rates/quotes/quotes.go" }),
	)
	expect(goQualityCandidates).toContainEqual(
		expect.objectContaining({ path: "gateway/shipments/cancel.go", matchingStartLine: 25 }),
	)
	expect(requests).not.toHaveBeenCalled()
}, 30000)

test("keep controls, component calls and repeated remote operations visible", async () => {
	const requests = refuseRequests()
	const workerCandidates = await fixtureCandidates("worker-deploys")
	expect(workerCandidates).toContainEqual(
		expect.objectContaining({ path: "src/jobs.js", line: 6, checkName: "workerQueue" }),
	)
	const queueControls = workerCandidates.flatMap((row) => ("controlSites" in row ? (row.controlSites ?? []) : []))
	expect(queueControls.map((row) => row.path)).toEqual(expect.arrayContaining(["src/monitor.js", "src/scaling.yaml"]))
	// keep the loop and call sites in the same review
	expect(await fixtureCandidates("model-calls")).toContainEqual(
		expect.objectContaining({ path: "src/deadline.js", line: 5, subject: "aiCalls" }),
	)
	expect(await fixtureCandidates("library-loans")).toContainEqual(
		expect.objectContaining({
			path: "src/routes/+page.svelte",
			line: 8,
			queryPath: "src/lib/LoanRow.svelte",
			queryLine: 6,
		}),
	)
	expect(await fixtureCandidates("freight-gateway/performance")).toContainEqual(
		expect.objectContaining({
			path: "rates/lanes/surcharges.go",
			line: 13,
			queryPath: "rates/partner/client.go",
			queryLine: 71,
		}),
	)
	expect(requests).not.toHaveBeenCalled()
}, 30000)

test("distinguish a route from the named handler and never score the lead as a report", async () => {
	const requests = refuseRequests()
	const securityCandidates = await fixtureCandidates("security-portal")
	const { labels } = await loadNamedFixture("security-portal")
	// find the required handler independently of the route check
	const handlerLabel = labels.plantedFindings.find((row) => row.symbolName === "exportAllUsers")
	if (!handlerLabel) {
		throw new Error("The handler label is missing")
	}
	expect(securityCandidates).toContainEqual(
		expect.objectContaining({
			subject: "accessControl",
			path: handlerLabel.filePath,
			line: 11,
			checkName: "routeHandler",
		}),
	)
	// require both the handler symbol and the labeled fingerprint
	const wrongSymbolReport = toTestInspectionFinding(handlerLabel.filePath, "<module>")
	expect(scoreInspectionFindings(labels, [wrongSymbolReport]).missedSymbols).toContain(
		`${handlerLabel.filePath} ${handlerLabel.symbolName}`,
	)
	const matchingReport = {
		...toTestInspectionFinding(handlerLabel.filePath, handlerLabel.symbolName, handlerLabel.fingerprint),
		findingType: handlerLabel.findingType,
		subject: handlerLabel.subject ?? "accessControl",
		focusLine: handlerLabel.focusLine ?? 11,
	}
	expect(scoreInspectionFindings(labels, [matchingReport]).missedSymbols).not.toContain(
		`${handlerLabel.filePath} ${handlerLabel.symbolName}`,
	)
	expect(requests).not.toHaveBeenCalled()
}, 30000)
