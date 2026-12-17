// the Inspection Findings eval runs each kind's finding pass and verification on each fixture repository, read through
// the fixture reader with no request to GitHub or Exa, scored against the fixture's labels. it makes real model calls,
// so it is started by hand before any change to an inspection prompt, the finding pass, or the model a kind calls.
// --inspection-model runs the Performance, Quality, and Tech Stack passes on another platform model

import { join } from "node:path"
import { type InspectionKind, type InspectionModel, inspectionModels } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { withInspectionCalls } from "@carlnotes/models/inspectionModelCalls"
import { runPerformanceStaticChecks } from "@carlnotes/pipeline/inspections/inspectionStaticChecks"
import { evalFlags, readGitState, saveEvalResult } from "../evalHarness"
import { CARLNOTES_COMMIT_BEFORE_WORKER_SPLIT, loadCarlNotesFixture, scoreCarlNotesFixture } from "./carlNotesFixture"
import { evaluateFixture, type FixtureReport } from "./evaluateInspectionFixture"
import {
	fixtureReadPlan,
	hasComparableSuiteCosts,
	passesInspectionGate,
	suiteCostChange,
	toInspectionEvalSuite,
} from "./inspectionEvalPolicy"
import { recordEvalSpend } from "./inspectionEvalSpend"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	FIXTURE_REPOSITORIES_PATH,
	loadInspectionFixture,
	PERFORMANCE_CONTROL_FIXTURE_NAMES,
	refuseRepositoryRequests,
	runFixtureInspectionFindingPass,
} from "./inspectionFixtures"
import { runTechStackEval } from "./techStackEval"

// Pin each comparison to the same bundled prompts.
delete Bun.env.LANGFUSE_PUBLIC_KEY
delete Bun.env.LANGFUSE_SECRET_KEY
// Apply the 9 of 10 and two-extra limits to each ten-issue suite. The release gate requires all 39 issues and 97 labels.
const MIN_FOUND_COUNT = 9
const MAX_UNLABELLED_COUNT = 2

// the platform model that --inspection-model names, which the Performance, Quality, and Tech Stack passes run on. with
// no flag each kind runs on its default model
const inspectionModelFlag = evalFlags["inspection-model"]
if (inspectionModelFlag !== undefined && !inspectionModels.includes(inspectionModelFlag as InspectionModel)) {
	throw new Error(`--inspection-model must be one of ${inspectionModels.join(", ")}, not ${inspectionModelFlag}`)
}
const boundInspectionModel = inspectionModelFlag as InspectionModel | undefined
// Validate the requested read before starting any paid work.
const requestedReadMode = evalFlags["read-mode"] ?? "full"
if (requestedReadMode !== "full" && requestedReadMode !== "incremental") {
	throw new Error("Expected full or incremental")
}
const readMode: "full" | "incremental" = requestedReadMode
// Allow isolated checks only for known suites.
const requestedSuite = evalFlags.suite
if (
	requestedSuite &&
	!["performance", "quality", "security", "worker-deploys", "model-calls", "upgrades"].includes(requestedSuite)
) {
	throw new Error("Unexpected suite")
}

// the fixtures in run order, each with the kind and model its calls run as. Security keeps its one allowed model
const FIXTURE_NAMES = [
	...BASELINE_PERFORMANCE_FIXTURE_NAMES,
	...PERFORMANCE_CONTROL_FIXTURE_NAMES,
	"quality-store",
	"security-portal",
]
const fixtureRuns = await Promise.all(
	FIXTURE_NAMES.filter(
		(selectedFixtureName) => !requestedSuite || toInspectionEvalSuite(selectedFixtureName) === requestedSuite,
	).map(async (fixtureName) => {
		const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		const inspectionKind: InspectionKind = fixture.labels.inspectionKind ?? "performance"
		const inspectionModel = inspectionKind === "security" ? SECURITY_INSPECTION_MODEL : boundInspectionModel
		// Bind the predecessor to the same model and selection.
		const pairedRead =
			readMode === "incremental"
				? await fixtureReadPlan(fixtureName, fixture.snapshotFiles, inspectionKind, inspectionModel)
				: undefined
		return { fixtureName, fixture, inspectionKind, inspectionModel, pair: pairedRead }
	}),
)

// a dry run lists each pass and the model it binds, and makes no call
if (evalFlags["dry-run"]) {
	const packagePlan =
		readMode === "incremental" && (!requestedSuite || requestedSuite === "upgrades")
			? await fixtureReadPlan(
					"tech-stack",
					new Map(Object.entries((await Bun.file(new URL("./tech-stack.json", import.meta.url)).json()).files)),
					"upgrades",
					boundInspectionModel,
				)
			: undefined
	console.table([
		...fixtureRuns.map(({ fixtureName, inspectionKind, inspectionModel, fixture, pair: pairedRead }) => ({
			fixtureName,
			readMode,
			selected: pairedRead?.decision.paths.length ?? fixture.snapshotFiles.size,
			inspectionKind,
			inspectionModel: inspectionModel ?? "default",
		})),
		...(!requestedSuite || requestedSuite === "upgrades"
			? [
					{
						fixtureName: "tech-stack",
						selected: packagePlan?.decision.paths.length,
						readMode,
						inspectionKind: "upgrades",
						inspectionModel: boundInspectionModel ?? "default",
					},
				]
			: []),
	])
	process.exit(0)
}

// refuse every request to GitHub or Exa, so every repository and context read comes from the fixture
refuseRepositoryRequests()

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
		async (modelAttempt, pendingCents) => {
			recordEvalSpend(modelAttempt, pendingCents)
			attempts.set(modelAttempt.id, modelAttempt)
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

// Keep independent fixture sessions isolated while the shared ledger serializes each admission.
const failedFixtures: string[] = []
async function evaluateStack(): Promise<Awaited<ReturnType<typeof runTechStackEval>>["report"] | undefined> {
	if (requestedSuite && requestedSuite !== "upgrades") {
		return
	}
	// Preserve other scores if the package fixture cannot complete.
	try {
		return (await runTechStackEval(boundInspectionModel, readMode)).report
	} catch (error) {
		recordFailure("tech-stack", error)
	}
}
// Record failures without exposing provider payloads.
function recordFailure(fixtureName: string, error: unknown): void {
	failedFixtures.push(fixtureName)
	console.error("Incomplete evaluation", fixtureName, error instanceof Error ? error.name : "Unknown error")
}
// Keep setup costs separate from target reports.
const techStackReport = await evaluateStack()
const fixtureReports: FixtureReport[] = []

// Bound concurrent calls and isolate fixture failures.
const pendingFixtures = [...fixtureRuns]
await Promise.all(
	Array.from({ length: Math.min(4, pendingFixtures.length) }, async () => {
		for (let fixtureRun = pendingFixtures.shift(); fixtureRun; fixtureRun = pendingFixtures.shift()) {
			// Finish independent fixtures even after a failed comparison.
			try {
				fixtureReports.push(await evaluateFixture(fixtureRun))
				console.log("Completed", fixtureRun.fixtureName, readMode)
			} catch (error) {
				recordFailure(fixtureRun.fixtureName, error)
			}
		}
	}),
)
fixtureReports.sort(
	(firstReport, secondReport) =>
		FIXTURE_NAMES.indexOf(firstReport.fixtureName) - FIXTURE_NAMES.indexOf(secondReport.fixtureName),
)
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
const suiteChecks = [
	...kindSuites,
	...performanceControlSuites,
	...(techStackReport ? [{ kind: "upgrades", passed: techStackReport.isBarMet }] : []),
].filter((suiteCheck) => !requestedSuite || suiteCheck.kind === requestedSuite)
const referenceFile = Bun.file(join(import.meta.dir, "../results/scoped-reads/before.json"))
const referenceReport = readMode === "full" && (await referenceFile.exists()) ? await referenceFile.json() : null
const suiteResults = suiteChecks.map((suiteCheck) => {
	const suiteReports = [...fixtureReports, ...(techStackReport ? [techStackReport] : [])].filter(
		(fixtureReport) => toInspectionEvalSuite(fixtureReport.fixtureName) === suiteCheck.kind,
	)
	const suiteCostDollars = suiteReports.reduce(
		(totalDollars, fixtureReport) => totalDollars + fixtureReport.receiptDollars,
		0,
	)
	const referenceFixtures = referenceReport?.fixtureReports.filter(
		(fixtureReport: { fixtureName: string }) => toInspectionEvalSuite(fixtureReport.fixtureName) === suiteCheck.kind,
	)
	const hasComparableCosts = hasComparableSuiteCosts(suiteReports, referenceFixtures)
	const baselineDollars = hasComparableCosts
		? referenceFixtures.reduce(
				(totalDollars: number, fixtureReport: { costDollars: number }) => totalDollars + fixtureReport.costDollars,
				0,
			)
		: undefined
	// Warn only for a comparable increase above the threshold.
	const costChange = suiteCostChange(suiteCostDollars, baselineDollars)
	if (costChange.warning) {
		console.warn("Suite cost increased over 20%", suiteCheck.kind)
	}
	return {
		...suiteCheck,
		labels: suiteReports.reduce(
			(passedLabelCount, fixtureReport) => passedLabelCount + fixtureReport.passedUnitCount,
			0,
		),
		units: suiteReports.reduce((labelCount, fixtureReport) => labelCount + fixtureReport.unitCount, 0),
		costDollars: suiteCostDollars,
		baselineDollars,
		...costChange,
	}
})
console.table(suiteResults)

// Check for refusals, unexpected aliases and responses served by a different model.
const findingPassEndings = [
	...(techStackReport ? [techStackReport.passEnding] : []),
	...fixtureReports.map((fixtureReport) => fixtureReport.passEnding),
]
const otherModelCallCount =
	(techStackReport?.otherModelCallCount ?? 0) + sumOf((fixtureReport) => fixtureReport.otherModelCallCount)
const hasCompletedOnBoundModel = !findingPassEndings.includes("refused") && otherModelCallCount === 0
console.log(
	`pass endings: ${findingPassEndings.join(", ")}; ${otherModelCallCount} calls outside the expected aliases or models`,
)
const passedRunCount = (techStackReport?.passedUnitCount ?? 0) + sumOf((fixtureReport) => fixtureReport.passedUnitCount)
const runCount = (techStackReport?.unitCount ?? 0) + sumOf((fixtureReport) => fixtureReport.unitCount)
const unsettledReceiptCount =
	(techStackReport?.unknownReceipts ?? 0) + sumOf((fixtureReport) => fixtureReport.unknownReceipts)
// Check coverage independently of the grade.
const isReadComplete =
	failedFixtures.length === 0 &&
	findingPassEndings.every((passEnding) => passEnding === "finished") &&
	fixtureReports.every(
		(fixtureReport) => !fixtureReport.unfinishedSubjects.length && fixtureReport.changedPathRead !== false,
	)
// Reconcile ranking costs and effective routes.
const isSuiteValid =
	suiteResults.every((suiteResult) => suiteResult.passed) &&
	hasCompletedOnBoundModel &&
	(!techStackReport ||
		(techStackReport.rankingDollars > 0 &&
			Math.abs(techStackReport.receiptDollars - techStackReport.costDollars) < 0.000001))
// Apply the full release bar only when all suites ran.
const isBarMet = requestedSuite
	? isSuiteValid && isReadComplete && !unsettledReceiptCount && passedRunCount === runCount
	: passesInspectionGate({
			found: foundCount,
			passed: passedRunCount,
			units: runCount,
			checks: isSuiteValid,
			complete: isReadComplete,
			unsettled: unsettledReceiptCount,
			offRoute: otherModelCallCount,
		})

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
const costDollars = (techStackReport?.costDollars ?? 0) + sumOf((fixtureReport) => fixtureReport.costDollars)
const barText = isBarMet ? "meets the bar" : "below the bar"
console.log(
	`found ${foundCount}/${plantedCount}, ${flaggedCount} flagged, ${unlabelledCount} unlabelled, fix effort matched ${fixEffortMatchedCount}/${foundCount}: ${barText}`,
)
// a run on a model other than the default saves under that model's name, such as inspection-findings-openai-premium
const evalResultName = boundInspectionModel
	? `inspection-findings-${boundInspectionModel.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
	: "inspection-findings"
await saveEvalResult({
	name:
		requestedSuite || evalFlags["read-mode"]
			? [`scoped-reads/${evalResultName}`, readMode, requestedSuite].filter(Boolean).join("-")
			: evalResultName,
	passedRunCount,
	runCount,
	inspectionRead: {
		readMode,
		model: boundInspectionModel ?? "default",
		findingPromptVersion: 19,
		scopeVersion: 1,
		failedFixtures,
		setupDollars: (techStackReport?.setupDollars ?? 0) + sumOf((fixtureReport) => fixtureReport.setupDollars),
		foundCount,
		unsettled: unsettledReceiptCount,
	},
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
	suites: suiteResults,
	fixtureReports: [...fixtureReports, ...(techStackReport ? [techStackReport] : [])],
})
