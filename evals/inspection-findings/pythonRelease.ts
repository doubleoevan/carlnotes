// Run a release plan's fixtures in priority order. Keep reference results out of the write path.

import { copyFile, rename } from "node:fs/promises"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { runComponentRelease } from "./componentRelease"
import { checkClinicCandidates } from "./dotnetCandidates"
import { evaluationSpend, withReleaseLedger } from "./inspectionEvalSpend"
import { GO_FIXTURE_NAMES, loadNamedFixture } from "./inspectionFixtures"
import { runSuite } from "./inspectionReleaseSuite"
import { checkOrderCandidates } from "./jvmCandidates"
import { checkRecipeCandidates } from "./phpCandidates"
import { checkInventoryCandidates } from "./pythonCandidates"
import { printExpectedStop, type ReleaseSpendLimit, readReleaseLimitDollars, stopsBeforeSuite } from "./releaseLimit"
import {
	applyEstimates,
	CSHARP_SUITES,
	JVM_SUITES,
	PHP_SUITES,
	priceReleasePlan,
	RELEASE_PLAN_NAMES,
	type ReleasePlanName,
	type ReleaseSuite,
	type ReleaseSuiteResult,
	RUBY_SUITES,
	RUST_SUITES,
	readCheckpoint,
	readMeanReceiptDollars,
	SWIFT_SUITES,
	toSuiteKey,
} from "./releasePlans"
import { failedSuites, passesFixture, passesTechStackChecks, type ReadModeScore, scoreReadMode } from "./releaseScores"
import { checkBikeCandidates } from "./rubyCandidates"
import { checkParcelCandidates } from "./rustCandidates"
import { checkHarborFixture } from "./swiftCandidates"

type ReleaseGateProgress = ReturnType<typeof evaluationSpend> & {
	isBarMet: boolean
	stoppedBeforeSuiteKey?: string
	unfinished: ReleaseSuite[]
	full: ReadModeScore
	incremental: ReadModeScore
	independent: { name: string; key: string; passed: boolean }[]
}

/**
 * Saves an atomic checkpoint after each fixture, even if the next authorization fails. The checkpoint of a plan that
 * the limit stopped names the suite that its last stop came before, until every suite is finished.
 */
export async function saveReleaseProgress(
	progressPath: string,
	suiteResults: Record<string, ReleaseSuiteResult>,
	releasePlan: ReleaseSuite[],
	blockedSuiteKeys: string[],
	evalSpend = evaluationSpend(),
	inspectionModel: InspectionModel = defaultInspectionModel(),
	stoppedBeforeSuiteKey?: string,
): Promise<ReleaseGateProgress> {
	const unfinishedSuites = releasePlan.filter(
		(releaseSuite) =>
			!suiteResults[releaseSuite.key] ||
			suiteResults[releaseSuite.key]?.passEnding !== "finished" ||
			blockedSuiteKeys.includes(releaseSuite.key),
	)
	const fullReadScore = scoreReadMode(suiteResults, "full")
	const incrementalReadScore = scoreReadMode(suiteResults, "incremental")
	// Keep the language fixtures outside the 97-unit denominator. Add the suites of another language if the plan holds them.
	const languageSuiteKeys = [...GO_FIXTURE_NAMES, "tech-stack-go", "tech-stack-python"].map((fixtureName) =>
		toSuiteKey(fixtureName, "full"),
	)
	const planSuiteKeys = [
		...RUST_SUITES,
		...JVM_SUITES,
		...PHP_SUITES,
		...CSHARP_SUITES,
		...RUBY_SUITES,
		...SWIFT_SUITES,
	]
		.map(([fixtureName, readMode]) => toSuiteKey(fixtureName, readMode))
		.filter((suiteKey) => releasePlan.some((releaseSuite) => releaseSuite.key === suiteKey))
	const independentSuites = [...languageSuiteKeys, ...planSuiteKeys].map((suiteKey) => {
		const suiteResult = suiteResults[suiteKey]
		const releaseSuite = releasePlan.find((planSuite) => planSuite.key === suiteKey)
		const isSuitePassed =
			// Check independent language suites on their own bars.
			!!suiteResult &&
			("isBarMet" in suiteResult
				? passesTechStackChecks(suiteResult)
				: !!releaseSuite && passesFixture(releaseSuite, suiteResult, suiteResults))
		return { name: suiteKey.slice(suiteKey.indexOf("/") + 1), key: suiteKey, passed: isSuitePassed }
	})
	// Never infer success from the completed portion of a refused or stopped gate.
	const isBarMet =
		!evalSpend.refused &&
		!unfinishedSuites.length &&
		fullReadScore.isBarMet &&
		incrementalReadScore.isBarMet &&
		independentSuites.every((independentSuite) => independentSuite.passed)
	const lastPlanStop = unfinishedSuites.length ? { stoppedBeforeSuiteKey } : {}
	const releaseProgress = {
		isBarMet,
		...evalSpend,
		...lastPlanStop,
		unfinished: unfinishedSuites,
		full: fullReadScore,
		incremental: incrementalReadScore,
		independent: independentSuites,
	}
	await Bun.write(
		`${progressPath}.tmp`,
		JSON.stringify({ ...releaseProgress, inspectionModel, plan: releasePlan, results: suiteResults }, null, 2),
	)
	await rename(`${progressPath}.tmp`, progressPath)
	return releaseProgress
}

/**
 * Runs one named release plan on the spend record and the price history that the environment names.
 */
export async function runRelease(
	planName: ReleasePlanName,
	isPlanOnly: boolean,
	inspectionModel?: InspectionModel,
	shouldRerunFailed = false,
): Promise<number> {
	const spendRecordPath = Bun.env.INSPECTION_EVAL_LEDGER
	const priceHistoryPath = Bun.env.INSPECTION_EVAL_PRICE_LEDGER
	if (!priceHistoryPath || !spendRecordPath || spendRecordPath === priceHistoryPath) {
		throw new Error("Set INSPECTION_EVAL_LEDGER and a separate read-only INSPECTION_EVAL_PRICE_LEDGER")
	}
	// Own the checkpoint before looking for previous results.
	const runNamedPlan = (): Promise<number> =>
		planName === "component-release"
			? runComponentRelease(spendRecordPath, priceHistoryPath, inspectionModel ?? defaultInspectionModel(), isPlanOnly)
			: runReleasePlan({
					planName,
					spendRecordPath,
					priceHistoryPath,
					limitSetting: Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS,
					isPlanOnly,
					inspectionModel: inspectionModel ?? defaultInspectionModel(),
					shouldRerunFailed,
				})
	return isPlanOnly ? runNamedPlan() : withReleaseLedger(spendRecordPath, runNamedPlan)
}

// the plan, the files and the owner's limit setting of one release run
type ReleaseRunOptions = {
	planName: ReleasePlanName
	spendRecordPath: string
	priceHistoryPath: string
	limitSetting: string | undefined
	isPlanOnly: boolean
	inspectionModel: InspectionModel
	shouldRerunFailed: boolean
	// the read of one suite and the unpaid candidate check, which a test replaces with stubs
	runReleaseSuite?: typeof runSuite
	checkCandidates?: (planName: ReleasePlanName) => Promise<void>
}

/**
 * Prices and resumes one plan, then runs its unrun suites until one would not fit under the owner's limit.
 */
export async function runReleasePlan({
	planName,
	spendRecordPath,
	priceHistoryPath,
	limitSetting,
	isPlanOnly,
	inspectionModel,
	shouldRerunFailed,
	runReleaseSuite = runSuite,
	checkCandidates = checkPlanCandidates,
}: ReleaseRunOptions): Promise<number> {
	// Quote every fixture before the first model request. A rehearsal prints every plan before any rule refuses it.
	const releasePlan = await priceReleasePlan(planName, priceHistoryPath)
	if (isPlanOnly) {
		await printPlans(priceHistoryPath)
	}
	// Resume only this spend record's checkpoint.
	const progressPath = `${spendRecordPath}.json`
	const releaseCheckpoint = await readCheckpoint(progressPath)
	const suiteResults = await resumeResults(
		progressPath,
		shouldRerunFailed,
		releasePlan,
		inspectionModel,
		runReleaseSuite,
	)
	// Quote only the requested reruns and keep all original denominators.
	const pendingSuites = shouldRerunFailed
		? failedSuites(releasePlan, suiteResults, readMeanReceiptDollars(spendRecordPath))
		: releasePlan.filter((releaseSuite) => suiteResults[releaseSuite.key]?.passEnding !== "finished")
	// Hold the run to the limit that the owner set, and print where that limit is expected to stop the run.
	const stoppedBeforeSuiteKey = releaseCheckpoint?.stoppedBeforeSuiteKey
	const limitDollars = readReleaseLimitDollars({
		limitSetting,
		hasCheckpoint: !!releaseCheckpoint,
		hasStoppedCheckpoint: !!stoppedBeforeSuiteKey,
		pendingSuites,
		spendRecordPath,
	})
	const spendLimit = { spendRecordPath, limitDollars }
	printSuites("Unrun suites", pendingSuites)
	printExpectedStop(pendingSuites, spendLimit)
	await checkCandidates(planName)
	if (shouldRerunFailed && pendingSuites.length) {
		// Preserve the previous attempt and invalidate every selected result before dispatch.
		if (!isPlanOnly) {
			await copyFile(progressPath, `${progressPath}.before-${Date.now()}`)
		}
		// Update the estimates for unrun work even if a later authorization fails.
		for (const pendingSuite of pendingSuites) {
			delete suiteResults[pendingSuite.key]
		}
		applyEstimates(releasePlan, pendingSuites)
		// Keep a durable list of requested reruns across an interruption.
		if (!isPlanOnly) {
			const evalSpend = evaluationSpend()
			await saveReleaseProgress(
				progressPath,
				suiteResults,
				releasePlan,
				[],
				evalSpend,
				inspectionModel,
				stoppedBeforeSuiteKey,
			)
		}
	}
	return completeRelease(releasePlan, progressPath, suiteResults, isPlanOnly, inspectionModel, {
		spendLimit,
		runReleaseSuite,
		stoppedBeforeSuiteKey,
	})
}

// Print every plan with its estimates, as a rehearsal shows them.
async function printPlans(priceHistoryPath: string): Promise<void> {
	for (const planName of RELEASE_PLAN_NAMES) {
		printSuites(`Plan ${planName}`, await priceReleasePlan(planName, priceHistoryPath))
	}
}

// Print a list of suites with each estimate and the total of the estimates.
function printSuites(heading: string, releaseSuites: ReleaseSuite[]): void {
	console.log(heading)
	console.table(releaseSuites)
	console.log(
		"Estimated total",
		releaseSuites.reduce((totalDollars, releaseSuite) => totalDollars + releaseSuite.estimate, 0).toFixed(2),
	)
}

// Check a plan's planted candidates and clean controls with no model call.
async function checkPlanCandidates(planName: ReleasePlanName): Promise<void> {
	// Check the fixture of a language's own plan first because the plan runs that language's suites first.
	const languageCheck = {
		"python-release": undefined,
		"rust-release": { fixtureName: "parcel-tracker", checkCandidates: checkParcelCandidates },
		"jvm-release": { fixtureName: "order-fulfillment", checkCandidates: checkOrderCandidates },
		"php-release": { fixtureName: "recipe-marketplace", checkCandidates: checkRecipeCandidates },
		"csharp-release": { fixtureName: "clinic-scheduling", checkCandidates: checkClinicCandidates },
		// the component plan has its own runner, which checks its fixtures
		"component-release": undefined,
		"swift-release": { fixtureName: "harbor-orders", checkCandidates: checkHarborFixture },
		"ruby-release": { fixtureName: "bike-rental", checkCandidates: checkBikeCandidates },
	}[planName]
	await languageCheck?.checkCandidates(await loadNamedFixture(languageCheck.fixtureName))
	// Every plan reads the inventory fixture.
	await checkInventoryCandidates(await loadNamedFixture("inventory-service"))
}

export async function resumeResults(
	progressPath: string,
	shouldRerunFailed: boolean,
	releasePlan: ReleaseSuite[],
	inspectionModel: InspectionModel,
	runReleaseSuite: typeof runSuite = runSuite,
): Promise<Record<string, ReleaseSuiteResult>> {
	const releaseCheckpoint = await readCheckpoint(progressPath)
	if (releaseCheckpoint?.refused) {
		throw new Error("The fixture ledger has already refused a charge")
	}
	// Require a checkpoint to select failed fixtures.
	if (shouldRerunFailed && !releaseCheckpoint?.results) {
		throw new Error("Reruns require a previous fixture checkpoint")
	}
	// Reject unlabelled and mixed-model results before dispatching another fixture.
	if (Object.keys(releaseCheckpoint?.results ?? {}).length && releaseCheckpoint?.inspectionModel !== inspectionModel) {
		throw new Error("The saved fixture results require the original inspection model")
	}
	await verifySavedSuites(releasePlan, releaseCheckpoint?.results ?? {}, inspectionModel, runReleaseSuite)
	// Preserve prior quotes for retained suites when a second rerun replaces only one result.
	applyEstimates(releasePlan, releaseCheckpoint?.plan ?? [])
	return releaseCheckpoint?.results ?? {}
}

async function verifySavedSuites(
	releasePlan: ReleaseSuite[],
	suiteResults: Record<string, ReleaseSuiteResult>,
	inspectionModel: InspectionModel,
	runReleaseSuite: typeof runSuite,
): Promise<void> {
	// Use the dry reader to compare the fixture and both maps without model calls.
	for (const [suiteKey, savedResult] of Object.entries(suiteResults)) {
		const releaseSuite = releasePlan.find((planSuite) => planSuite.key === suiteKey)
		if (!releaseSuite || !savedResult) {
			throw new Error(`Unknown saved release suite ${suiteKey}`)
		}
		await runReleaseSuite(releaseSuite, true, inspectionModel, savedResult)
	}
}

export async function attemptSuite(
	releaseSuite: ReleaseSuite,
	isPlanOnly: boolean,
	inspectionModel: InspectionModel | undefined,
	suiteResults: Record<string, ReleaseSuiteResult>,
	blockedSuiteKeys: string[],
	runReleaseSuite: typeof runSuite = runSuite,
): Promise<void> {
	console.log(isPlanOnly ? "Planned" : "Starting", releaseSuite.key, releaseSuite.estimate)
	try {
		const suiteResult = await runReleaseSuite(releaseSuite, isPlanOnly, inspectionModel)
		if (suiteResult) {
			suiteResults[releaseSuite.key] = suiteResult
			// Keep each refusal beside the scored attempt, including the paired predecessor.
			console.log(
				"Decisions",
				releaseSuite.key,
				JSON.stringify({ prior: suiteResult.predecessorDecisions ?? [], current: suiteResult.decisions ?? [] }),
			)
		}
	} catch (error) {
		// Keep failures separate from paid evidence.
		blockedSuiteKeys.push(releaseSuite.key)
		console.error("Incomplete fixture", releaseSuite.key, error instanceof Error ? error.name : "Unknown")
	}
}

// what a run of a plan takes beside the plan and its results
type CompleteReleaseOptions = {
	// the limit that a paid run checks before each suite
	spendLimit?: ReleaseSpendLimit
	// the read of one suite, which a test replaces with a stub
	runReleaseSuite?: typeof runSuite
	// the suite that the last stopped run stopped before. each save keeps it, so that a resume that was interrupted can
	// still use the owner's higher limit
	stoppedBeforeSuiteKey?: string
}

export async function completeRelease(
	releasePlan: ReleaseSuite[],
	progressPath: string,
	suiteResults: Record<string, ReleaseSuiteResult>,
	isPlanOnly: boolean,
	inspectionModel?: InspectionModel,
	{ spendLimit, runReleaseSuite, stoppedBeforeSuiteKey }: CompleteReleaseOptions = {},
): Promise<number> {
	const blockedSuiteKeys: string[] = []
	// Skip completed fixtures on a restart. Check the limit before a paid suite alone.
	const isSuiteUnfinished = (releaseSuite: ReleaseSuite): boolean =>
		suiteResults[releaseSuite.key]?.passEnding !== "finished"
	const unrunSuites = releasePlan.filter(isSuiteUnfinished)
	const paidSpendLimit = isPlanOnly ? undefined : spendLimit
	let lastStoppedSuiteKey = stoppedBeforeSuiteKey
	for (const [suiteIndex, releaseSuite] of unrunSuites.entries()) {
		const { key: suiteKey } = releaseSuite
		// Stop immediately on a refused reservation.
		if (evaluationSpend().refused) {
			break
		}
		// List this suite and the later ones, then the earlier ones that did not finish, which a resume runs again.
		const attemptedSuites = unrunSuites.slice(0, suiteIndex)
		const unfinishedSuites = [...unrunSuites.slice(suiteIndex), ...attemptedSuites.filter(isSuiteUnfinished)]
		// Stop before a suite that would reach the limit, and name that suite in the checkpoint.
		if (stopsBeforeSuite(unfinishedSuites, paidSpendLimit)) {
			lastStoppedSuiteKey = suiteKey
			break
		}
		await attemptSuite(releaseSuite, isPlanOnly, inspectionModel, suiteResults, blockedSuiteKeys, runReleaseSuite)
		// Checkpoint the current result even if the model returned a partial answer.
		if (evaluationSpend().refused) {
			blockedSuiteKeys.push(suiteKey)
		}
		if (!isPlanOnly) {
			const { microdollars } = await saveReleaseProgress(
				progressPath,
				suiteResults,
				releasePlan,
				blockedSuiteKeys,
				evaluationSpend(),
				inspectionModel,
				lastStoppedSuiteKey,
			)
			console.log("Recorded", suiteKey, microdollars)
		}
	}
	// Require both complete modes and all independent language checks.
	if (isPlanOnly) {
		return blockedSuiteKeys.length ? 1 : 0
	}
	const releaseProgress = await saveReleaseProgress(
		progressPath,
		suiteResults,
		releasePlan,
		blockedSuiteKeys,
		evaluationSpend(),
		inspectionModel,
		lastStoppedSuiteKey,
	)
	console.log(JSON.stringify(releaseProgress))
	return releaseProgress.isBarMet ? 0 : 1
}
