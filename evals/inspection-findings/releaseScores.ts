// Score a release run's results against the bars of the release gate.
import type { FixtureReport } from "./evaluateInspectionFixture"
import {
	MAX_UNLABELLED_COUNT,
	passesFixtureChecks,
	passesInspectionGate,
	requiredControlFindingCount,
	scoreInspectionKinds,
} from "./inspectionEvalPolicy"
import { PERFORMANCE_CONTROL_FIXTURE_NAMES } from "./inspectionFixtures"
import {
	estimateCost,
	type InspectionReadMode,
	pairedFixtureNames,
	type ReleaseSuite,
	type ReleaseSuiteResult,
	type TechStackReport,
	toSuiteKey,
} from "./releasePlans"

export function passesTechStackChecks(techStackReport: TechStackReport): boolean {
	return (
		techStackReport.passEnding === "finished" &&
		techStackReport.isBarMet &&
		techStackReport.otherModelCallCount === 0 &&
		// Require a priced ranking and a complete delivery.
		!techStackReport.unknownReceipts &&
		techStackReport.rankingDollars > 0 &&
		techStackReport.passedUnitCount === techStackReport.unitCount &&
		Math.abs(techStackReport.receiptDollars - techStackReport.costDollars) < 0.000001
	)
}

// Select all contributors to a failed group without changing the separate gate calculation.
export function failedSuites(
	releasePlan: ReleaseSuite[],
	suiteResults: Record<string, ReleaseSuiteResult>,
	meanCallPrice: number,
): ReleaseSuite[] {
	return releasePlan.flatMap((releaseSuite) => {
		const suiteResult = suiteResults[releaseSuite.key]
		if (!suiteResult) {
			return [releaseSuite]
		}
		// Price both phases again from the same ledger before replacing a failed attempt.
		const repricedSuites = [{ ...releaseSuite, estimate: estimateCost(suiteResult, meanCallPrice) }]
		if ("isBarMet" in suiteResult) {
			return passesTechStackChecks(suiteResult) ? [] : repricedSuites
		}
		return passesFixture(releaseSuite, suiteResult, suiteResults) ? [] : repricedSuites
	})
}

export function passesFixture(
	releaseSuite: ReleaseSuite,
	fixtureReport: FixtureReport,
	suiteResults: Record<string, ReleaseSuiteResult>,
): boolean {
	// Keep the exact label and clean control checks for every read.
	const isControlFixture = PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(releaseSuite.fixtureName)
	// Require a complete read and every labelled unit.
	if (
		!passesFixtureChecks(fixtureReport, isControlFixture ? 0 : MAX_UNLABELLED_COUNT) ||
		fixtureReport.passedUnitCount !== fixtureReport.unitCount ||
		fixtureReport.changedPathRead === false ||
		fixtureReport.leftOutFindings.length
	) {
		return false
	}
	// Count extras across the same ten-issue suite, leaving independent languages separate.
	if (
		isControlFixture ||
		!pairedFixtureNames.includes(releaseSuite.fixtureName) ||
		!fixtureReport.unlabelledFindings.length
	) {
		return true
	}
	// Combine only the other fixtures in this kind and read mode.
	const peerFixtureNames = pairedFixtureNames.filter(
		(fixtureName) => !PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(fixtureName),
	)
	const unlabelledFindingCount = peerFixtureNames.reduce((countSum, fixtureName) => {
		const peerResult = suiteResults[toSuiteKey(fixtureName, releaseSuite.mode)]
		const isSameKind = peerResult && "kind" in peerResult && peerResult.kind === fixtureReport.kind
		return countSum + (isSameKind ? peerResult.unlabelledFindings.length : 0)
	}, 0)
	return unlabelledFindingCount <= MAX_UNLABELLED_COUNT
}

export type ReadModeScore = Omit<Parameters<typeof passesInspectionGate>[0], "checks"> & { isBarMet: boolean }
export function scoreReadMode(
	suiteResults: Record<string, ReleaseSuiteResult>,
	readMode: InspectionReadMode,
): ReadModeScore {
	const pairedResults = pairedFixtureNames.map((fixtureName) => suiteResults[toSuiteKey(fixtureName, readMode)])
	const fixtureReports = pairedResults.filter(
		(pairedResult): pairedResult is FixtureReport => !!pairedResult && "foundSymbols" in pairedResult,
	)
	const techStackReport = pairedResults.at(-1)
	// Keep the original release denominators. The score's keys are the gate's own.
	const readModeScore = {
		found: fixtureReports.flatMap((fixtureReport) => fixtureReport.foundSymbols).length,
		passed: pairedResults.reduce((countSum, pairedResult) => countSum + (pairedResult?.passedUnitCount ?? 0), 0),
		units: pairedResults.reduce((countSum, pairedResult) => countSum + (pairedResult?.unitCount ?? 0), 0),
		complete:
			techStackReport?.passEnding === "finished" &&
			fixtureReports.length === pairedFixtureNames.length - 1 &&
			fixtureReports.every(
				(fixtureReport) =>
					fixtureReport.passEnding === "finished" &&
					!fixtureReport.unfinishedSubjects.length &&
					fixtureReport.changedPathRead !== false,
			),
		unsettled: pairedResults.reduce((countSum, pairedResult) => countSum + (pairedResult?.unknownReceipts ?? 0), 0),
		offRoute: pairedResults.reduce((countSum, pairedResult) => countSum + (pairedResult?.otherModelCallCount ?? 0), 0),
	}
	// Keep controls independent of the ten-issue suites.
	const hasCleanFixtures = fixtureReports.every(
		(fixtureReport) =>
			!fixtureReport.flaggedCleanSymbols.length &&
			!fixtureReport.leftOutFindings.length &&
			!fixtureReport.secretMarkerLeakCount &&
			(!PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(fixtureReport.fixtureName) ||
				(!fixtureReport.unlabelledFindings.length &&
					fixtureReport.foundSymbols.length === requiredControlFindingCount(fixtureReport.fixtureName))),
	)
	const isEveryKindPassed = scoreInspectionKinds(fixtureReports).every((kindScore) => kindScore.passed)
	const isTechStackPassed = !!techStackReport && "isBarMet" in techStackReport && passesTechStackChecks(techStackReport)
	const isBarMet = passesInspectionGate({
		...readModeScore,
		checks: isTechStackPassed && hasCleanFixtures && isEveryKindPassed,
	})
	return { ...readModeScore, isBarMet }
}
