// the Inspection Findings eval runs each kind's finding pass and verification on each fixture repository, read through
// the fixture reader with no request to GitHub or Exa, scored against the fixture's labels. it makes real model calls,
// so it is started by hand before any change to an inspection prompt, the finding pass, or the model a kind calls

import { join } from "node:path"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspections"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { inspectModel } from "@carlnotes/models/models"
import { readGitState, saveEvalResult } from "../evalHarness"
import {
	FIXTURE_REPOSITORIES_PATH,
	type InspectionFixtureScore,
	loadInspectionFixture,
	refuseRepositoryRequests,
	runFixtureInspectionFindingPass,
	SCORED_FIXTURE_NAMES,
	scoreInspectionFindings,
} from "./inspectionFixtures"
import { runTechStackEval } from "./techStackEval"

// the pass bar: at least 9 of the 10 planted issues found, no clean or left-out flag, and at most 2 unlabelled findings.
// the fix efforts that differ from their labels are reported, outside the bar
const MIN_FOUND_COUNT = 9
const MAX_UNLABELLED_COUNT = 2

// refuse every request to GitHub or Exa, so every repository and context read comes from the fixture
refuseRepositoryRequests()

// one fixture's report: its score, with how its pass ended and what it cost, took, and used
type FixtureReport = InspectionFixtureScore & {
	kind: "performance" | "quality"
	fixtureMechanisms: { filePath: string; symbolName: string; mechanism: string; findingType: string }[]
	receiptCount: number
	receiptDollars: number
	maxGapMs: number
	toolResultBytes: number
	unknownReceipts: number
	fixtureName: string
	commitSha: string
	passEnding: string
	costDollars: number
	durationSeconds: number
	usage: InspectionFindingUsage
}

// run the pass on each fixture in turn, with the Performance reservation's Budget
const { report: stack } = await runTechStackEval()
const fixtureReports: FixtureReport[] = []
for (const fixtureName of [...SCORED_FIXTURE_NAMES, "quality-store"]) {
	// the fixture, which a changed tree refuses before any call, and the pass on it
	const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
	const startedAt = performance.now()
	const attempts = new Map<string, InspectionModelAttempt>()
	const findInspectionFindingsResult = await withInspectionCalls(
		fixtureName,
		"finder",
		() => runFixtureInspectionFindingPass(fixture),
		async (row) => {
			attempts.set(row.id, row)
		},
	)
	const receipts = [...attempts.values()]
	const receiptDollars = receipts.reduce((sum, call) => sum + (call.costDollars ?? 0), 0)
	const maxGapMs = Math.max(
		0,
		...receipts.slice(1).map((entry, index) => entry.startedAt - (receipts[index]?.startedAt ?? entry.startedAt)),
	)
	const toolResultBytes = receipts.flatMap((entry) => entry.tools).reduce((sum, tool) => sum + tool.resultBytes, 0)
	if (Math.abs(receiptDollars + fixture.context.costDollars - findInspectionFindingsResult.costDollars) > 0.000001) {
		throw new Error("Inspection receipts disagree with the fixture charge")
	}

	// the score, with what the pass cost and used
	// The locked synthetic repositories contain no customer code. Record the exact mechanism behind a disputed label.
	fixtureReports.push({
		kind: fixture.labels.inspectionKind ?? "performance",
		fixtureMechanisms: findInspectionFindingsResult.inspectionFindings.map(
			({ filePath, symbolName, mechanism, findingType }) => ({
				filePath,
				symbolName,
				mechanism,
				findingType,
			}),
		),
		receiptCount: receipts.length,
		receiptDollars,
		maxGapMs,
		toolResultBytes,
		unknownReceipts: receipts.filter((row) => row.costDollars === null).length,
		fixtureName,
		commitSha: fixture.commitSha,
		passEnding: findInspectionFindingsResult.passEnding,
		costDollars: findInspectionFindingsResult.costDollars,
		durationSeconds: Math.round((performance.now() - startedAt) / 1000),
		usage: findInspectionFindingsResult.usage,
		...scoreInspectionFindings(fixture.labels, findInspectionFindingsResult.inspectionFindings),
	})
}

// the totals across the fixtures, and whether they meet the bar
const sumOf = (toCount: (fixtureReport: FixtureReport) => number): number =>
	fixtureReports.reduce((sum, fixtureReport) => sum + toCount(fixtureReport), 0)
const foundCount = sumOf((fixtureReport) => fixtureReport.foundSymbols.length)
const plantedCount = foundCount + sumOf((fixtureReport) => fixtureReport.missedSymbols.length)
const flaggedCount = sumOf(
	(fixtureReport) => fixtureReport.flaggedCleanSymbols.length + fixtureReport.leftOutFindings.length,
)
const unlabelledCount = sumOf((fixtureReport) => fixtureReport.unlabelledFindings.length)
const fixEffortMatchedCount = foundCount - sumOf((fixtureReport) => fixtureReport.fixEffortMisses.length)
const suites = (["performance", "quality"] as const).map((inspectionKind) => {
	const reports = fixtureReports.filter((report) => report.kind === inspectionKind)
	const foundCount = reports.flatMap((report) => report.foundSymbols).length
	const flaggedCount = reports.flatMap((report) => [...report.flaggedCleanSymbols, ...report.leftOutFindings]).length
	const extraCount = reports.flatMap((report) => report.unlabelledFindings).length
	return {
		kind: inspectionKind,
		found: foundCount,
		flagged: flaggedCount,
		extras: extraCount,
		passed: foundCount >= MIN_FOUND_COUNT && flaggedCount === 0 && extraCount <= MAX_UNLABELLED_COUNT,
	}
})
console.table(suites)
const isBarMet = stack.isBarMet && suites.every((suite) => suite.passed)

// print each fixture's line, its misses and flags, and every unlabelled finding for a person to read and label
for (const fixtureReport of fixtureReports) {
	const { fixtureName, passedUnitCount, unitCount, costDollars, durationSeconds } = fixtureReport
	console.log(`${fixtureName}: ${passedUnitCount}/${unitCount} labels, $${costDollars.toFixed(2)}, ${durationSeconds}s`)

	// each miss, each flag, and each finding no label names
	const reportLines = [
		...fixtureReport.missedSymbols.map((missedSymbol) => `missed ${missedSymbol}`),
		...fixtureReport.flaggedCleanSymbols.map((flaggedSymbol) => `flagged clean ${flaggedSymbol}`),
		...fixtureReport.fixEffortMisses.map((fixEffortMiss) => `fix effort ${fixEffortMiss}`),
		...[...fixtureReport.leftOutFindings, ...fixtureReport.unlabelledFindings].map(
			({ filePath, symbolName, findingType, mechanism }) =>
				`unlabelled ${filePath} ${symbolName} ${findingType}: ${mechanism}`,
		),
	]
	for (const reportLine of reportLines) {
		console.log(`  ${reportLine}`)
	}
}

// the summary line, then the saved result, which the badge counts
const costDollars = stack.costDollars + sumOf((fixtureReport) => fixtureReport.costDollars)
const barText = isBarMet ? "meets the bar" : "below the bar"
console.log(
	`found ${foundCount}/${plantedCount}, ${flaggedCount} flagged, ${unlabelledCount} unlabelled, fix effort matched ${fixEffortMatchedCount}/${foundCount}: ${barText}`,
)
await saveEvalResult({
	name: "inspection-findings",
	passedRunCount: stack.passedUnitCount + sumOf((fixtureReport) => fixtureReport.passedUnitCount),
	runCount: stack.unitCount + sumOf((fixtureReport) => fixtureReport.unitCount),
	ranOn: new Date().toISOString().slice(0, 10),
	...readGitState(),
	writerModelIds: [
		inspectModel("performance", undefined, "fullRead").aiModelAlias,
		inspectModel("performance").aiModelAlias,
		inspectModel("quality", undefined, "fullRead").aiModelAlias,
		inspectModel("quality").aiModelAlias,
	],
	graderModelId: "labels",
	costDollars,
	isBarMet,
	fixtureReports: [...fixtureReports, stack],
})
