// the Inspection Findings eval runs each kind's finding pass and verification on each fixture repository, read through
// the fixture reader with no request to GitHub or Exa, scored against the fixture's labels. it makes real model calls,
// so it is started by hand before any change to an inspection prompt, the finding pass, or the model a kind calls.
// --inspection-model runs the Performance, Quality, and Tech Stack passes on another platform model

import { join } from "node:path"
import {
	DEFAULT_INSPECTION_MODEL,
	type InspectionKind,
	type InspectionModel,
	inspectionEvalModels,
} from "@carlnotes/contracts/enums"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { evalFlags, readGitState, saveEvalResult } from "../evalHarness"
import { runCarlNotesDogfoodEval } from "./carlNotesDogfoodEval"
import { runDecisionGate } from "./decisionRelease"
import { evaluateFixture, type FixtureReport } from "./evaluateInspectionFixture"
import {
	fixtureReadPlan,
	hasComparableSuiteCosts,
	isGoSuite,
	MAX_UNLABELLED_COUNT,
	passesFixtureChecks,
	passesInspectionGate,
	requiredControlFindingCount,
	scoreInspectionKinds,
	suiteCostChange,
	toInspectionEvalSuite,
} from "./inspectionEvalPolicy"
import { evaluationSpend } from "./inspectionEvalSpend"
import {
	BASELINE_PERFORMANCE_FIXTURE_NAMES,
	GO_FIXTURE_NAMES,
	loadNamedFixture,
	PERFORMANCE_CONTROL_FIXTURE_NAMES,
	refuseRepositoryRequests,
} from "./inspectionFixtures"
import { runReliabilityGate } from "./inspectionReliability"
import { runOpusRelease } from "./opusRelease"
import { checkInventoryCandidates } from "./pythonCandidates"
import { runRelease } from "./pythonRelease"
import { RELEASE_PLAN_NAMES } from "./releasePlans"
import { readStackFixture, runTechStackEval, type TechStackFixtureName } from "./techStackEval"

// Pin each comparison to the same bundled prompts.
delete Bun.env.LANGFUSE_PUBLIC_KEY
delete Bun.env.LANGFUSE_SECRET_KEY
// the platform model that --inspection-model names, which the Performance, Quality, and Tech Stack passes run on. with
// no flag each kind runs on the default model that DEFAULT_INSPECTION_MODEL names
const inspectionModelFlag = evalFlags["inspection-model"]
if (inspectionModelFlag !== undefined && !inspectionEvalModels.includes(inspectionModelFlag as InspectionModel)) {
	throw new Error(`--inspection-model must be one of ${inspectionEvalModels.join(", ")}, not ${inspectionModelFlag}`)
}
const boundInspectionModel = inspectionModelFlag as InspectionModel | undefined
const measuredInspectionModel = boundInspectionModel ?? defaultInspectionModel()
// Validate the requested read before starting any paid work.
const requestedReadMode = evalFlags["read-mode"] ?? "full"
if (requestedReadMode !== "full" && requestedReadMode !== "incremental") {
	throw new Error("Expected full or incremental")
}
const readMode: "full" | "incremental" = requestedReadMode
// Allow isolated checks only for known suites.
const requestedSuite = evalFlags.suite
const releasePlanName = RELEASE_PLAN_NAMES.find((planName) => planName === requestedSuite)
if (evalFlags["rerun-failed"] && !releasePlanName) {
	throw new Error(`--rerun-failed requires --suite ${RELEASE_PLAN_NAMES.join(" or --suite ")}`)
}
// check fresh Opus calls against the frozen fixture revisions
if (requestedSuite === "opus-release") {
	refuseRepositoryRequests()
	process.exit(await runOpusRelease(Bun.argv.includes("--plan") || !!evalFlags["dry-run"], measuredInspectionModel))
}
// Measure the worker sample and then the full release gate on one ledger.
if (requestedSuite === "guidance-release") {
	refuseRepositoryRequests()
	process.exit(await runDecisionGate(Bun.argv.includes("--plan") || !!evalFlags["dry-run"], measuredInspectionModel))
}
// Run the reliability checks only on local fixture trees.
if (requestedSuite === "python-reliability" || requestedSuite === "worker-reliability") {
	refuseRepositoryRequests()
	process.exit(
		await runReliabilityGate(
			Bun.argv.includes("--plan") || !!evalFlags["dry-run"],
			boundInspectionModel,
			requestedSuite === "worker-reliability",
		),
	)
}
// Run one release plan's suites in the plan's order on one spend record.
if (releasePlanName) {
	refuseRepositoryRequests()
	process.exit(
		await runRelease(
			releasePlanName,
			Bun.argv.includes("--plan") || !!evalFlags["dry-run"],
			boundInspectionModel,
			!!evalFlags["rerun-failed"],
		),
	)
}
const SUITE_NAMES = [
	"python-upgrades",
	"performance",
	"quality",
	"security",
	"worker-deploys",
	"model-calls",
	"upgrades",
]
const GO_SUITE_NAMES = [...GO_FIXTURE_NAMES, "tech-stack-go"].map(toInspectionEvalSuite)
if (requestedSuite && ![...SUITE_NAMES, ...GO_SUITE_NAMES].includes(requestedSuite)) {
	throw new Error("Unexpected suite")
}
// Reject independent language fixtures that have no predecessor.
if (
	readMode === "incremental" &&
	requestedSuite &&
	(isGoSuite(requestedSuite) || requestedSuite === "python-upgrades")
) {
	throw new Error("The independent language suites run full reads only")
}

// the fixtures in run order, each with the kind and model its calls run as. Security keeps its one allowed model
const FIXTURE_NAMES = [
	...BASELINE_PERFORMANCE_FIXTURE_NAMES,
	...PERFORMANCE_CONTROL_FIXTURE_NAMES,
	"quality-store",
	"security-portal",
	...(readMode === "full" ? GO_FIXTURE_NAMES : []),
]
const fixtureRuns = await Promise.all(
	FIXTURE_NAMES.filter(
		(selectedFixtureName) => !requestedSuite || toInspectionEvalSuite(selectedFixtureName) === requestedSuite,
	).map(async (fixtureName) => {
		const fixture = await loadNamedFixture(fixtureName)
		if (fixtureName === "inventory-service") {
			await checkInventoryCandidates(fixture)
		}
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

// Verify the frozen Python evidence in either offline mode.
if (
	(evalFlags["dry-run"] || Bun.argv.includes("--plan")) &&
	readMode === "full" &&
	(!requestedSuite || requestedSuite === "python-upgrades")
) {
	const pythonTechStackFixture = await readStackFixture("tech-stack-python")
	console.log(
		"python-upgrades",
		measuredInspectionModel,
		Object.keys(pythonTechStackFixture.files).length,
		pythonTechStackFixture.planted.length,
	)
}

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
			inspectionModel: inspectionModel ?? measuredInspectionModel,
		})),
		...(!requestedSuite || requestedSuite === "upgrades"
			? [
					{
						fixtureName: "tech-stack",
						selected: packagePlan?.decision.paths.length,
						readMode,
						inspectionKind: "upgrades",
						inspectionModel: measuredInspectionModel,
					},
				]
			: []),
		...(readMode === "full" && (!requestedSuite || requestedSuite === "go-upgrades")
			? [
					{
						fixtureName: "tech-stack-go",
						readMode,
						inspectionKind: "upgrades",
						inspectionModel: measuredInspectionModel,
					},
				]
			: []),
	])
	process.exit(0)
}

// refuse every request to GitHub, Exa or a package registry
refuseRepositoryRequests()

// --plan exercises locked selection and grading inputs without starting any paid suite.
const isPlanOnly = Bun.argv.includes("--plan")
if (Bun.argv.includes("--dogfood-carlnotes")) {
	process.exit(await runCarlNotesDogfoodEval(isPlanOnly))
}

// --plan prints each fixture's commit, file count, and planted findings, and makes no call
if (isPlanOnly) {
	for (const { fixtureName, fixture } of fixtureRuns) {
		console.log(fixtureName, fixture.commitSha, fixture.snapshotFiles.size, fixture.labels.plantedFindings.length)
	}
	process.exit(0)
}

// keep independent fixture sessions isolated while recordEvalSpend admits their model calls one at a time
const failedFixtures: string[] = []
async function evaluateStack(
	fixtureName: TechStackFixtureName,
): Promise<Awaited<ReturnType<typeof runTechStackEval>>["report"] | undefined> {
	if (requestedSuite && requestedSuite !== toInspectionEvalSuite(fixtureName)) {
		return
	}
	// Preserve other scores if the package fixture cannot complete.
	try {
		return (await runTechStackEval(boundInspectionModel, readMode, fixtureName)).report
	} catch (error) {
		recordFailure(fixtureName, error)
	}
}
// Record failures without exposing provider payloads.
function recordFailure(fixtureName: string, error: unknown): void {
	failedFixtures.push(fixtureName)
	console.error("Incomplete evaluation", fixtureName, error instanceof Error ? error.name : "Unknown error")
}
// Keep setup costs separate from target reports.
const pythonTechStackReport = readMode === "full" ? await evaluateStack("tech-stack-python") : undefined
const npmTechStackReport = await evaluateStack("tech-stack")
const goTechStackReport = readMode === "full" ? await evaluateStack("tech-stack-go") : undefined
const techStackReports = [npmTechStackReport, goTechStackReport, pythonTechStackReport].filter(
	(techStackReport) => techStackReport !== undefined,
)
// Count npm in the original totals. Score Go and Python package fixtures independently.
const countedTechStackReport =
	requestedSuite === "python-upgrades"
		? pythonTechStackReport
		: requestedSuite === "go-upgrades"
			? goTechStackReport
			: npmTechStackReport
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
// count the release gate's fixtures or the requested suite's fixtures alone
const countedFixtureReports = fixtureReports.filter(
	(fixtureReport) => requestedSuite || !isGoSuite(toInspectionEvalSuite(fixtureReport.fixtureName)),
)
const sumOf = (toCount: (fixtureReport: FixtureReport) => number): number =>
	countedFixtureReports.reduce((sum, fixtureReport) => sum + toCount(fixtureReport), 0)
const foundCount = sumOf((fixtureReport) => fixtureReport.foundSymbols.length)
const plantedCount = foundCount + sumOf((fixtureReport) => fixtureReport.missedSymbols.length)
const flaggedCount = sumOf(
	(fixtureReport) => fixtureReport.flaggedCleanSymbols.length + fixtureReport.leftOutFindings.length,
)
const unlabelledCount = sumOf((fixtureReport) => fixtureReport.unlabelledFindings.length)
const fixEffortMatchedCount = foundCount - sumOf((fixtureReport) => fixtureReport.fixEffortMisses.length)

// each kind's suite meets the bar on its own fixtures, and a stored text that holds a fake key fails it
const kindSuites = scoreInspectionKinds(countedFixtureReports)
// score each control fixture independently of the original threshold
const performanceControlSuites = PERFORMANCE_CONTROL_FIXTURE_NAMES.map((fixtureName) => {
	const controlFixtureReport = fixtureReports.find((fixtureReport) => fixtureReport.fixtureName === fixtureName)
	return {
		kind: fixtureName,
		found: controlFixtureReport?.foundSymbols.length,
		passed:
			// require a complete fixture report
			!!controlFixtureReport &&
			controlFixtureReport.passEnding === "finished" &&
			!controlFixtureReport.unfinishedSubjects.length &&
			!controlFixtureReport.unknownReceipts &&
			// check symbol coverage and fixture labels
			controlFixtureReport.foundSymbols.length === requiredControlFindingCount(fixtureName) &&
			controlFixtureReport.passedUnitCount === controlFixtureReport.unitCount &&
			!controlFixtureReport.leftOutFindings.length &&
			!controlFixtureReport.unlabelledFindings.length &&
			!controlFixtureReport.secretMarkerLeakCount,
	}
})
// score each Go fixture as a suite of its own
const goSuites = GO_FIXTURE_NAMES.map((fixtureName) => {
	const goFixtureReport = fixtureReports.find((fixtureReport) => fixtureReport.fixtureName === fixtureName)
	return {
		kind: toInspectionEvalSuite(fixtureName),
		found: goFixtureReport?.foundSymbols.length,
		flagged: goFixtureReport?.flaggedCleanSymbols.length,
		extras: goFixtureReport?.unlabelledFindings.length,
		secretLeaks: goFixtureReport?.secretMarkerLeakCount,
		passed: !!goFixtureReport && passesFixtureChecks(goFixtureReport, MAX_UNLABELLED_COUNT),
	}
})
const suiteChecks = [
	...kindSuites,
	...performanceControlSuites,
	...(readMode === "full" ? goSuites : []),
	...techStackReports.map(({ fixtureName, isBarMet }) => ({
		kind: toInspectionEvalSuite(fixtureName),
		passed: isBarMet,
	})),
].filter((suiteCheck) => !requestedSuite || suiteCheck.kind === requestedSuite)
const referenceFile = Bun.file(join(import.meta.dir, "../results/scoped-reads/before.json"))
const referenceReport = readMode === "full" && (await referenceFile.exists()) ? await referenceFile.json() : null
const suiteResults = suiteChecks.map((suiteCheck) => {
	const suiteReports = [...fixtureReports, ...techStackReports].filter(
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
	...(countedTechStackReport ? [countedTechStackReport.passEnding] : []),
	...countedFixtureReports.map((fixtureReport) => fixtureReport.passEnding),
]
const otherModelCallCount =
	(countedTechStackReport?.otherModelCallCount ?? 0) + sumOf((fixtureReport) => fixtureReport.otherModelCallCount)
const hasCompletedOnBoundModel = !findingPassEndings.includes("refused") && otherModelCallCount === 0
console.log(
	`pass endings: ${findingPassEndings.join(", ")}; ${otherModelCallCount} calls outside the expected aliases or models`,
)
const passedRunCount =
	(countedTechStackReport?.passedUnitCount ?? 0) + sumOf((fixtureReport) => fixtureReport.passedUnitCount)
const runCount = (countedTechStackReport?.unitCount ?? 0) + sumOf((fixtureReport) => fixtureReport.unitCount)
const unpricedModelAttemptCount =
	(countedTechStackReport?.unknownReceipts ?? 0) + sumOf((fixtureReport) => fixtureReport.unknownReceipts)
// Check coverage independently of the grade.
const isReadComplete =
	!evaluationSpend().refused &&
	(requestedSuite !== undefined ||
		readMode !== "full" ||
		(!!pythonTechStackReport?.isBarMet &&
			// Require the independent Python ranking to finish on its bound model.
			pythonTechStackReport.passEnding === "finished" &&
			!pythonTechStackReport.unknownReceipts &&
			!pythonTechStackReport.otherModelCallCount &&
			pythonTechStackReport.rankingDollars > 0 &&
			Math.abs(pythonTechStackReport.receiptDollars - pythonTechStackReport.costDollars) < 0.000001)) &&
	failedFixtures.every((fixtureName) => !requestedSuite && isGoSuite(toInspectionEvalSuite(fixtureName))) &&
	findingPassEndings.every((passEnding) => passEnding === "finished") &&
	countedFixtureReports.every(
		(fixtureReport) => !fixtureReport.unfinishedSubjects.length && fixtureReport.changedPathRead !== false,
	)
// Reconcile ranking costs and effective routes.
const isSuiteValid =
	suiteResults.every((suiteResult) => suiteResult.passed || (!requestedSuite && isGoSuite(suiteResult.kind))) &&
	hasCompletedOnBoundModel &&
	(!countedTechStackReport ||
		(countedTechStackReport.rankingDollars > 0 &&
			Math.abs(countedTechStackReport.receiptDollars - countedTechStackReport.costDollars) < 0.000001))
// Apply the full release bar only when all suites ran.
const isBarMet = requestedSuite
	? isSuiteValid && isReadComplete && !unpricedModelAttemptCount && runCount > 0 && passedRunCount === runCount
	: passesInspectionGate({
			found: foundCount,
			passed: passedRunCount,
			units: runCount,
			checks: isSuiteValid,
			complete: isReadComplete,
			unsettled: unpricedModelAttemptCount,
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
		...fixtureReport.otherKindFindings.map(
			({ filePath, symbolName, findingType }) => `planted for another kind ${filePath} ${symbolName} ${findingType}`,
		),
	]
	for (const reportLine of reportLines) {
		console.log(`  ${reportLine}`)
	}
}

// the summary line, then the saved result, which the badge counts
const costDollars = fixtureReports.reduce(
	(totalDollars, fixtureReport) => totalDollars + fixtureReport.costDollars,
	techStackReports.reduce((totalDollars, techStackReport) => totalDollars + techStackReport.costDollars, 0),
)
const barText = isBarMet ? "meets the bar" : "below the bar"
console.log(
	`found ${foundCount}/${plantedCount}, ${flaggedCount} flagged, ${unlabelledCount} unlabelled, fix effort matched ${fixEffortMatchedCount}/${foundCount}: ${barText}`,
)
// a named model, or an environment default other than production's, saves under the model's name, such as
// inspection-findings-openai-premium, so that the badge result stays production's
const evalResultName =
	boundInspectionModel || measuredInspectionModel !== DEFAULT_INSPECTION_MODEL
		? `inspection-findings-${measuredInspectionModel.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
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
		refusals: evaluationSpend().refusals,
		model: measuredInspectionModel,
		findingPromptVersion: 19,
		scopeVersion: 1,
		failedFixtures,
		setupDollars: (countedTechStackReport?.setupDollars ?? 0) + sumOf((fixtureReport) => fixtureReport.setupDollars),
		foundCount,
		unsettled: unpricedModelAttemptCount,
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
	fixtureReports: [...fixtureReports, ...techStackReports],
})
