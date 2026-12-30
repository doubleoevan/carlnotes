import { FALLBACK_PROMPT_TEMPLATES } from "@carlnotes/models/prompts/fetch"
import { promptCoverage } from "../promptCoverage"
// the Inspection Findings eval runs each kind's finding pass and verification on each fixture repository, read through
// the fixture reader with no request to GitHub or Exa, scored against the fixture's labels. it makes real model calls,
// so it is started by hand before any change to an inspection prompt, the finding pass, or the model a kind calls.
// --inspection-model runs the Performance, Quality, and Tech Stack passes on another platform model

import { join } from "node:path"
import { DEFAULT_INSPECTION_MODEL } from "@carlnotes/contracts/enums"
import { SECURITY_INSPECTION_MODEL } from "@carlnotes/contracts/inspectionProviders"
import { toInspectionModelAliases } from "@carlnotes/models/inspectionModelAliases"
import { evalFlags, readGitState, saveEvalResult } from "../evalHarness"
import { evaluateFixture, type FixtureReport } from "./evaluateInspectionFixture"
import { inspectionEvalPlan } from "./inspectionEvalPlan"
import {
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
import { GO_FIXTURE_NAMES, PERFORMANCE_CONTROL_FIXTURE_NAMES } from "./inspectionFixtures"
import { runTechStackEval } from "./techStackEval"
import type { TechStackFixtureName } from "./techStackFixtures"

// Schedule only fixtures that passed the offline selection checks.
const { fixtureRuns, fixtureNames, requestedSuite, readMode, boundInspectionModel, measuredInspectionModel } =
	await inspectionEvalPlan()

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
		fixtureNames.indexOf(firstReport.fixtureName) - fixtureNames.indexOf(secondReport.fixtureName),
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
		findingPromptVersion: Number(
			FALLBACK_PROMPT_TEMPLATES["inspection-performance-findings"].match(/^version: (\d+)/m)?.[1],
		),
		promptDigests: Object.fromEntries(
			Object.entries(FALLBACK_PROMPT_TEMPLATES)
				.filter(([name]) => {
					const suites = promptCoverage[name]
					return Array.isArray(suites) && suites.includes("inspection-findings")
				})
				.map(([name, text]) => [name, Bun.SHA256.hash(text, "hex")]),
		),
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
