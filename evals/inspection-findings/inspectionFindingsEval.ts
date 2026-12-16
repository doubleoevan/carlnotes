// the Inspection Findings eval runs each kind's finding pass and verification on each fixture repository, read through
// the fixture reader with no request to GitHub or Exa, scored against the fixture's labels. it makes real model calls,
// so it is started by hand before any change to an inspection prompt, the finding pass, or the model a kind calls.
// --inspection-model runs the Performance, Quality, and Tech Stack passes on another platform model

import { join } from "node:path"
import { type InspectionKind, type InspectionModel, inspectionModels } from "@carlnotes/contracts/enums"
import type { InspectionFindingUsage } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { isSecurityInspectionModelId, SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { SECURITY_INSPECTION_ALIASES, toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { runPerformanceStaticChecks } from "@carlnotes/pipeline/inspections/inspectionStaticChecks"
import { evalFlags, readGitState, saveEvalResult } from "../evalHarness"
import { CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT, loadCarlNotesFixture, scoreCarlNotesFixture } from "./carlNotesFixture"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	FIXTURE_REPOSITORIES_PATH,
	type InspectionFixtureScore,
	loadInspectionFixture,
	PERFORMANCE_CONTROL_FIXTURE_NAMES,
	refuseRepositoryRequests,
	runFixtureInspectionFindingPass,
	scoreInspectionFindings,
} from "./inspectionFixtures"
import { toInspectionModelCallReport } from "./inspectionModelCallReport"
import { runTechStackEval } from "./techStackEval"

// the pass bar: at least 9 of the 10 planted issues found, no clean or left-out flag, and at most 2 unlabelled findings.
// the fix efforts that differ from their labels are reported, outside the bar
const MIN_FOUND_COUNT = 9
const MAX_UNLABELLED_COUNT = 2

// the platform model that --inspection-model names, which the Performance, Quality, and Tech Stack passes run on. with
// no flag each kind runs on its default model
const inspectionModelFlag = evalFlags["inspection-model"]
if (inspectionModelFlag !== undefined && !inspectionModels.includes(inspectionModelFlag as InspectionModel)) {
	throw new Error(`--inspection-model must be one of ${inspectionModels.join(", ")}, not ${inspectionModelFlag}`)
}
const boundInspectionModel = inspectionModelFlag as InspectionModel | undefined

// the fixtures in run order, each with the kind and model its calls run as. Security keeps its one allowed model
const FIXTURE_NAMES = [
	...BASELINE_PERFORMANCE_FIXTURE_NAMES,
	...PERFORMANCE_CONTROL_FIXTURE_NAMES,
	"quality-store",
	"security-portal",
]
const fixtureRuns = await Promise.all(
	FIXTURE_NAMES.map(async (fixtureName) => {
		const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		const inspectionKind: InspectionKind = fixture.labels.inspectionKind ?? "performance"
		const inspectionModel = inspectionKind === "security" ? SECURITY_INSPECTION_MODEL : boundInspectionModel
		return { fixtureName, fixture, inspectionKind, inspectionModel }
	}),
)

// a dry run lists each pass and the model it binds, and makes no call
if (evalFlags["dry-run"]) {
	console.table([
		...fixtureRuns.map(({ fixtureName, inspectionKind, inspectionModel }) => ({
			fixtureName,
			inspectionKind,
			inspectionModel: inspectionModel ?? "default",
		})),
		{ fixtureName: "tech-stack", inspectionKind: "upgrades", inspectionModel: boundInspectionModel ?? "default" },
	])
	process.exit(0)
}

// refuse every request to GitHub or Exa, so every repository and context read comes from the fixture
refuseRepositoryRequests()

// one fixture's report: its score, with how its pass ended and what it cost, took, and used
type FixtureReport = InspectionFixtureScore & {
	// the fixture, each finding's mechanism, and how many stored texts hold the fixture's fake key marker
	kind: "performance" | "quality" | "security"
	fixtureName: string
	models: string[]
	coverage: { subject: string; files: number }[]
	unfinishedSubjects: string[]
	commitSha: string
	fixtureMechanisms: { filePath: string; symbolName: string; mechanism: string; findingType: string }[]
	secretMarkerLeakCount: number
	// the receipts of the pass's calls
	receiptCount: number
	receiptDollars: number
	maxGapMs: number
	toolResultBytes: number
	unknownReceipts: number
	// how the pass ended, the models that served its calls and the calls on another model's alias, and what it cost,
	// took, and used
	passEnding: string
	modelIds: string[]
	otherModelCallCount: number
	costDollars: number
	durationSeconds: number
	usage: InspectionFindingUsage
}

// --plan exercises locked selection and grading inputs without starting any paid suite.
const isPlanOnly = Bun.argv.includes("--plan")
if (Bun.argv.includes("--dogfood-carlnotes")) {
	const startedAt = performance.now()
	const fixture = await loadCarlNotesFixture()
	const fixtureScore = scoreCarlNotesFixture(fixture)
	const inspectionFindingCandidates = runPerformanceStaticChecks(fixture.snapshotFiles)
	console.log({
		inspectedCommit: CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT,
		files: fixture.snapshotFiles.size,
		missingPaths: fixtureScore.missingPaths,
		aiCalls: inspectionFindingCandidates.get("aiCalls")?.length,
		capacityAndDeploys: inspectionFindingCandidates.get("capacityAndDeploys")?.length,
	})
	// reject incomplete fixture coverage
	if (
		fixtureScore.missingPaths.length ||
		!inspectionFindingCandidates.has("aiCalls") ||
		!inspectionFindingCandidates.has("capacityAndDeploys")
	) {
		throw new Error("Incomplete dogfood evidence")
	}
	// stop after validation for a plan-only run
	if (isPlanOnly) {
		process.exit(0)
	}

	// Keep this separate from the synthetic score. Store locations and receipts, never code or prompts.
	const attempts = new Map<string, InspectionModelAttempt>()
	const pass = await withInspectionCalls(
		"carlnotes-dogfood",
		"finder",
		() => runFixtureInspectionFindingPass(fixture),
		async (row) => {
			attempts.set(row.id, row)
		},
	)
	// score the findings and total recorded costs
	const dogfoodScore = scoreCarlNotesFixture(fixture, pass)
	const receipts = [...attempts.values()]
	const costDollars = receipts.reduce((sum, row) => sum + (row.costDollars ?? 0), 0)
	// require a passing score and consistent receipts
	const isBarMet =
		dogfoodScore.isBarMet &&
		!!receipts.length &&
		receipts.every((row) => row.costDollars !== null) &&
		Math.abs(costDollars - pass.costDollars) < 0.000001
	const dogfoodResult = {
		...dogfoodScore,
		isBarMet,
		inspectedCommit: CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT,
		treeHash: fixture.commitSha,
		durationSeconds: Math.round((performance.now() - startedAt) / 1000),
		costDollars,
		coverage: [...pass.coveredPathsBySubject].map(([subject, paths]) => ({ subject, files: paths.size })),
		unfinishedSubjects: pass.unfinishedSubjects,
		passEnding: pass.passEnding,
		models: [...new Set(receipts.map((row) => [row.modelId ?? row.alias, row.effort].join("/")))],
	}
	console.log(dogfoodResult)
	await saveEvalResult({
		name: "inspection-findings-carlnotes",
		...readGitState(),
		ranOn: new Date().toISOString().slice(0, 10),
		writerModelIds: dogfoodResult.models,
		graderModelId: "pinned-sites",
		runCount: 1,
		passedRunCount: Number(isBarMet),
		isBarMet,
		costDollars,
		fixtureReports: [dogfoodResult],
	})
	process.exit(isBarMet ? 0 : 1)
}

// --plan prints each fixture's commit, file count, and planted findings, and makes no call
if (isPlanOnly) {
	for (const { fixtureName, fixture } of fixtureRuns) {
		console.log(fixtureName, fixture.commitSha, fixture.snapshotFiles.size, fixture.labels.plantedFindings.length)
	}
	process.exit(0)
}

// run the pass on each fixture in turn, with the Performance reservation's Budget
const { report: stack } = await runTechStackEval(boundInspectionModel)
const fixtureReports: FixtureReport[] = []
for (const { fixtureName, fixture, inspectionKind, inspectionModel } of fixtureRuns) {
	// the pass on the fixture. a Security fixture's calls run as a Security inspection on its one allowed model, and
	// another fixture's on the bound model if the run names one
	const isSecurityFixture = inspectionKind === "security"
	const startedAt = performance.now()
	const attempts = new Map<string, InspectionModelAttempt>()
	const findInspectionFindingsResult = await withInspectionCalls(
		fixtureName,
		"finder",
		() => runFixtureInspectionFindingPass(fixture),
		async (row) => {
			attempts.set(row.id, row)
		},
		inspectionModel ? { inspectionKind, inspectionModel } : undefined,
	)
	const receipts = [...attempts.values()]

	// the models that served the calls, and the calls on an alias the bound model does not run
	const { modelIds, otherModelCallCount } = toInspectionModelCallReport({
		attempts: receipts,
		inspectionKind,
		inspectionModel,
	})

	// a Security call that names another alias, or that another model served, fails the run before scoring
	const wrongModelReceipts = isSecurityFixture
		? receipts.filter(
				(modelCallReceipt) =>
					!SECURITY_INSPECTION_ALIASES.includes(modelCallReceipt.alias) ||
					(modelCallReceipt.modelId !== undefined && !isSecurityInspectionModelId(modelCallReceipt.modelId)),
			)
		: []
	if (wrongModelReceipts.length > 0) {
		const wrongModels = wrongModelReceipts.map((modelCallReceipt) => modelCallReceipt.modelId ?? modelCallReceipt.alias)
		throw new Error(`${fixtureName} called models outside the Security set: ${wrongModels.join(", ")}`)
	}

	// what the receipts cost, the longest wait between calls, and the tool results' size. the cost must match the charge
	const receiptDollars = receipts.reduce((sum, call) => sum + (call.costDollars ?? 0), 0)
	const maxGapMs = Math.max(
		0,
		...receipts.slice(1).map((entry, index) => entry.startedAt - (receipts[index]?.startedAt ?? entry.startedAt)),
	)
	const toolResultBytes = receipts.flatMap((entry) => entry.tools).reduce((sum, tool) => sum + tool.resultBytes, 0)
	if (Math.abs(receiptDollars + fixture.context.costDollars - findInspectionFindingsResult.costDollars) > 0.000001) {
		throw new Error("Inspection receipts disagree with the fixture charge")
	}

	// the findings and the architecture read that hold the fixture's fake key marker, which no stored text may hold
	const { secretMarker } = fixture.labels
	const storedTexts = [
		...findInspectionFindingsResult.inspectionFindings,
		findInspectionFindingsResult.architecture,
	].map((storedValue) => JSON.stringify(storedValue))
	const secretMarkerLeakCount = secretMarker
		? storedTexts.filter((storedText) => storedText.includes(secretMarker)).length
		: 0

	// the score, with what the pass cost and used
	// The locked synthetic repositories contain no customer code. Record the exact mechanism behind a disputed label.
	fixtureReports.push({
		kind: fixture.labels.inspectionKind ?? "performance",
		models: [...new Set(receipts.map((row) => [row.modelId ?? row.alias, row.effort].join("/")))],
		coverage: [...findInspectionFindingsResult.coveredPathsBySubject].map(([subject, paths]) => ({
			subject,
			files: paths.size,
		})),
		unfinishedSubjects: findInspectionFindingsResult.unfinishedSubjects,
		secretMarkerLeakCount,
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
		modelIds,
		otherModelCallCount,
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

// each kind's suite meets the bar on its own fixtures, and a stored text that holds a fake key fails it
const kindSuites = (["performance", "quality", "security"] as const).map((inspectionKind) => {
	const reports = fixtureReports.filter(
		(report) => report.kind === inspectionKind && !PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(report.fixtureName),
	)
	const foundCount = reports.flatMap((report) => report.foundSymbols).length
	const flaggedCount = reports.flatMap((report) => [...report.flaggedCleanSymbols, ...report.leftOutFindings]).length
	const extraCount = reports.flatMap((report) => report.unlabelledFindings).length
	const secretLeakCount = reports.reduce((leakCountSum, report) => leakCountSum + report.secretMarkerLeakCount, 0)

	// the suite's row in the table
	return {
		kind: inspectionKind,
		found: foundCount,
		flagged: flaggedCount,
		extras: extraCount,
		secretLeaks: secretLeakCount,
		passed:
			foundCount >= MIN_FOUND_COUNT &&
			flaggedCount === 0 &&
			extraCount <= MAX_UNLABELLED_COUNT &&
			secretLeakCount === 0,
	}
})
// score each control fixture independently of the original threshold
const performanceControlSuites = PERFORMANCE_CONTROL_FIXTURE_NAMES.map((fixtureName) => {
	const fixtureReport = fixtureReports.find((row) => row.fixtureName === fixtureName)
	return {
		kind: fixtureName,
		found: fixtureReport?.foundSymbols.length,
		passed:
			// require a complete fixture report
			!!fixtureReport &&
			fixtureReport.passEnding === "finished" &&
			!fixtureReport.unfinishedSubjects.length &&
			!fixtureReport.unknownReceipts &&
			// check symbol coverage and fixture labels
			fixtureReport.foundSymbols.length === (fixtureName === "model-calls" ? 6 : 3) &&
			fixtureReport.passedUnitCount === fixtureReport.unitCount &&
			!fixtureReport.leftOutFindings.length &&
			!fixtureReport.unlabelledFindings.length &&
			!fixtureReport.secretMarkerLeakCount,
	}
})
const suites = [...kindSuites, ...performanceControlSuites]
console.table(suites)

// a run on a bound model also needs every pass to end without a refusal and every call on the bound model's aliases
const findingPassEndings = [stack.passEnding, ...fixtureReports.map((fixtureReport) => fixtureReport.passEnding)]
const otherModelCallCount = stack.otherModelCallCount + sumOf((fixtureReport) => fixtureReport.otherModelCallCount)
const hasCompletedOnBoundModel = !findingPassEndings.includes("refused") && otherModelCallCount === 0
console.log(
	`pass endings: ${findingPassEndings.join(", ")}; ${otherModelCallCount} calls off the bound model's aliases`,
)
const isBarMet = stack.isBarMet && suites.every((suite) => suite.passed) && hasCompletedOnBoundModel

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
// a run on a model other than the default saves under that model's name, such as inspection-findings-openai-premium
const evalResultName = boundInspectionModel
	? `inspection-findings-${boundInspectionModel.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
	: "inspection-findings"
await saveEvalResult({
	name: evalResultName,
	passedRunCount: stack.passedUnitCount + sumOf((fixtureReport) => fixtureReport.passedUnitCount),
	runCount: stack.unitCount + sumOf((fixtureReport) => fixtureReport.unitCount),
	ranOn: new Date().toISOString().slice(0, 10),
	...readGitState(),
	writerModelIds: [
		toInspectionModelAliases("performance", boundInspectionModel).fullRead,
		toInspectionModelAliases("performance", boundInspectionModel).inspection,
		toInspectionModelAliases("quality", boundInspectionModel).fullRead,
		toInspectionModelAliases("quality", boundInspectionModel).inspection,
		toInspectionModelAliases("security", SECURITY_INSPECTION_MODEL).fullRead,
		toInspectionModelAliases("security", SECURITY_INSPECTION_MODEL).inspection,
	],
	graderModelId: "labels",
	costDollars,
	isBarMet,
	suites: [...suites, { kind: "upgrades", passed: stack.isBarMet }],
	fixtureReports: [...fixtureReports, stack],
})
