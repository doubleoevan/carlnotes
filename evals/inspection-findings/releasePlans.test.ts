// Check the release plans, their prices and the runner around them with stub suites and temporary files.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { readEvalSpendRecord } from "./inspectionEvalSpend"
import { refuseRequests } from "./inspectionEvalTestFixtures"
import { runRelease, saveReleaseProgress } from "./pythonRelease"
import {
	estimateCost,
	priceReleasePlan,
	RELEASE_PLAN_NAMES,
	type ReleasePlanName,
	type ReleaseSuite,
	readCommittedReports,
	type TechStackReport,
} from "./releasePlans"
import {
	addSettledCharges,
	captureOutput,
	createReleaseRunPaths,
	createSuiteStub,
	createTemporaryFolder,
	RUST_SUITE_KEYS,
	runStubRelease,
	toFinishedReport,
} from "./releaseRunTestFixtures"

// Return a finished Tech Stack report that found all three of its actions, which passes the suite's own bar.
function toTechStackReport(): TechStackReport {
	return {
		passEnding: "finished",
		isBarMet: true,
		found: 3,
		passedUnitCount: 3,
		unitCount: 3,
		otherModelCallCount: 0,
		unknownReceipts: 0,
		rankingDollars: 0.01,
		receiptDollars: 0.1,
		costDollars: 0.1,
	} as unknown as TechStackReport
}

test("Rust suites have priority in the Rust plan and the Python plan keeps its order", async () => {
	const { priceHistoryPath } = await createReleaseRunPaths()
	const pythonPlan = await priceReleasePlan("python-release", priceHistoryPath)
	const rustPlan = await priceReleasePlan("rust-release", priceHistoryPath)
	// List the Rust full read, the Rust Tech Stack fixture and the Rust pair before every suite of the Python plan.
	expect(rustPlan.slice(0, 3).map((releaseSuite) => releaseSuite.key)).toEqual(RUST_SUITE_KEYS)
	expect(rustPlan.slice(3)).toEqual(pythonPlan)
	// Keep the Python plan's 21 suites in the order that the plan had before the Rust plan.
	expect(pythonPlan.map((releaseSuite) => releaseSuite.key)).toEqual([
		"full/inventory-service",
		"full/tech-stack-python",
		"incremental/inventory-service",
		"incremental/orders-api",
		"incremental/shop-monorepo",
		"incremental/model-calls",
		"incremental/worker-deploys",
		"incremental/quality-store",
		"incremental/security-portal",
		"incremental/tech-stack",
		"full/orders-api",
		"full/shop-monorepo",
		"full/model-calls",
		"full/worker-deploys",
		"full/quality-store",
		"full/security-portal",
		"full/tech-stack",
		"full/freight-gateway/performance",
		"full/freight-gateway/quality",
		"full/freight-gateway/security",
		"full/tech-stack-go",
	])
})

test("recent prices: a suite takes a later run's charges and each call counts the mean of the latest charges", async () => {
	const priceHistoryPath = join(createTemporaryFolder(), "prices.sqlite")
	// Settle 50 older charges at one dollar, then the latest 200 at ten cents.
	addSettledCharges(priceHistoryPath, "older", 50, 1)
	addSettledCharges(priceHistoryPath, "recent", 200, 0.1)
	// Save a later run that finished three full suites and left one incremental suite partial.
	const laterRunCosts = { receiptCount: 30, receiptDollars: 4.25, setupDollars: 0.25 }
	const finishedFullRead = { ...laterRunCosts, readMode: "full", passEnding: "finished" }
	const laterRunResults = {
		"full/inventory-service": { ...finishedFullRead, fixtureName: "inventory-service" },
		"full/freight-gateway/performance": { ...finishedFullRead, fixtureName: "freight-gateway/performance" },
		"full/orders-api": { ...finishedFullRead, fixtureName: "orders-api", receiptCount: 80 },
		"incremental/inventory-service": {
			...laterRunCosts,
			fixtureName: "inventory-service",
			readMode: "incremental",
			passEnding: "partial",
		},
	}
	await Bun.write(`${priceHistoryPath}.json`, JSON.stringify({ results: laterRunResults }))
	const rustPlan = await priceReleasePlan("rust-release", priceHistoryPath)
	const suiteEstimates = Object.fromEntries(rustPlan.map((releaseSuite) => [releaseSuite.key, releaseSuite.estimate]))
	// Take the later run's charges for a suite it finished and for the Rust suite that a finished suite prices.
	expect(suiteEstimates["full/inventory-service"]).toBe(4.5)
	expect(suiteEstimates["full/freight-gateway/performance"]).toBe(4.5)
	expect(suiteEstimates["full/parcel-tracker"]).toBe(4.5)
	// Count 80 calls at the ten cent mean of the latest 200 charges. The whole history's mean is 28 cents.
	expect(suiteEstimates["full/orders-api"]).toBe(8.25)
	// Keep the committed cost of the suite that the later run did not finish.
	const committedReports = await readCommittedReports("incremental")
	const estimateCommittedCost = (fixtureName: string): number[] =>
		committedReports
			.filter((committedReport) => committedReport.fixtureName === fixtureName)
			.map((committedReport) => estimateCost(committedReport, 0.1))
	expect([suiteEstimates["incremental/inventory-service"]]).toEqual(estimateCommittedCost("inventory-service"))
	// Price the Rust pair from the costliest committed Performance pair, with that pair's predecessor.
	expect([suiteEstimates["incremental/parcel-tracker"]]).toEqual(estimateCommittedCost("model-calls"))
})

test("a failed candidate check stops the run before any paid read", async () => {
	captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 60)
	// Fail the unpaid check of the planted candidates, and keep the name of each plan that the check receives.
	const checkedPlanNames: ReleasePlanName[] = []
	const checkCandidates = async (planName: ReleasePlanName): Promise<void> => {
		checkedPlanNames.push(planName)
		throw new Error("The parcel fixture lost a candidate")
	}
	const releaseRun = runStubRelease({ releaseRunPaths, limitSetting: "60", suiteStub, checkCandidates })
	await expect(releaseRun).rejects.toThrow("The parcel fixture lost a candidate")
	// Check the Rust plan once, then read no suite, take no charge and save no checkpoint.
	expect(checkedPlanNames).toEqual(["rust-release"])
	expect([suiteStub.paidSuiteKeys, suiteStub.plannedSuiteKeys]).toEqual([[], []])
	expect(readEvalSpendRecord(releaseRunPaths.spendRecordPath).microdollars).toBe(0)
	expect(await Bun.file(releaseRunPaths.progressPath).exists()).toBe(false)
})

test("a Rust suite that misses an issue or an action fails apart from the release gate's counts", async () => {
	const releaseRunPaths = await createReleaseRunPaths()
	const rustPlan = await priceReleasePlan("rust-release", releaseRunPaths.priceHistoryPath)
	const [fullReadKey = "", techStackKey = "", incrementalReadKey = ""] = RUST_SUITE_KEYS
	// Finish every suite of the plan with all three of its labels, and Rust Tech Stack with all three of its actions.
	const finishedReports = rustPlan.map((releaseSuite) => [releaseSuite.key, toFinishedReport(releaseSuite)])
	const finishedResults = { ...Object.fromEntries(finishedReports), [techStackKey]: toTechStackReport() }
	const saveProgress = (suiteResults: typeof finishedResults): ReturnType<typeof saveReleaseProgress> =>
		saveReleaseProgress(releaseRunPaths.progressPath, suiteResults, rustPlan, [], undefined, "anthropicPremium")
	const finishedProgress = await saveProgress(finishedResults)
	const toRustPasses = (releaseProgress: typeof finishedProgress): boolean[] =>
		RUST_SUITE_KEYS.map(
			(suiteKey) =>
				releaseProgress.independent.find((independentSuite) => independentSuite.key === suiteKey)?.passed ?? false,
		)
	expect(toRustPasses(finishedProgress)).toEqual([true, true, true])
	// Miss one planted issue in the Rust full read and one action in Rust Tech Stack. Keep the Rust pair whole.
	const missedIssueReport = { ...finishedResults[fullReadKey], passedUnitCount: 2, missedSymbols: ["load_parcels"] }
	const missedActionReport = { ...toTechStackReport(), isBarMet: false, found: 2, passedUnitCount: 2 }
	const missedProgress = await saveProgress({
		...finishedResults,
		[fullReadKey]: missedIssueReport,
		[techStackKey]: missedActionReport,
	})
	// Fail both suites on their own bars and the run with them, and leave the third Rust suite passing.
	expect(toRustPasses(missedProgress)).toEqual([false, false, true])
	expect(missedProgress.isBarMet).toBe(false)
	expect(
		missedProgress.independent.find((independentSuite) => independentSuite.key === incrementalReadKey)?.passed,
	).toBe(true)
	// Keep the release gate's counts of both read modes as the original suites alone give them.
	expect([missedProgress.full, missedProgress.incremental]).toEqual([
		finishedProgress.full,
		finishedProgress.incremental,
	])
	expect([missedProgress.full.units, missedProgress.incremental.units]).toEqual([24, 24])
	// Show the failed suite's counts in the result file.
	const releaseCheckpoint = await Bun.file(releaseRunPaths.progressPath).json()
	expect(releaseCheckpoint.results[fullReadKey]).toMatchObject({
		passedUnitCount: 2,
		unitCount: 3,
		missedSymbols: ["load_parcels"],
	})
	expect(releaseCheckpoint.results[techStackKey]).toMatchObject({ found: 2, isBarMet: false })
})

test("a rehearsal prints both plans with their estimates and makes no paid call", async () => {
	const fetchSpy = refuseRequests()
	const printedOutput = captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 60)
	expect(await runStubRelease({ releaseRunPaths, limitSetting: "60", suiteStub, isPlanOnly: true })).toBe(0)
	// Print the Python plan's 21 suites and the Rust plan's 24, each plan with its total.
	const [pythonPlan, rustPlan] = printedOutput.loggedTables as ReleaseSuite[][]
	expect(printedOutput.loggedLines.slice(0, 4)).toEqual([
		"Plan python-release",
		"Estimated total 21.00",
		"Plan rust-release",
		"Estimated total 24.00",
	])
	expect(pythonPlan).toHaveLength(21)
	expect(rustPlan?.slice(0, 3).map((releaseSuite) => releaseSuite.key)).toEqual(RUST_SUITE_KEYS)
	expect(rustPlan?.slice(3)).toEqual(pythonPlan ?? [])
	// Rehearse every suite of the selected plan with no paid read, no request, no charge and no checkpoint.
	expect(suiteStub.plannedSuiteKeys).toEqual(rustPlan?.map((releaseSuite) => releaseSuite.key) ?? [])
	expect(suiteStub.paidSuiteKeys).toEqual([])
	expect(fetchSpy).not.toHaveBeenCalled()
	expect(readEvalSpendRecord(releaseRunPaths.spendRecordPath).microdollars).toBe(0)
	expect(await Bun.file(releaseRunPaths.progressPath).exists()).toBe(false)
})

test("each plan needs a spend record and a separate price history", async () => {
	const restoreSettings = saveEnvSettings(["INSPECTION_EVAL_LEDGER", "INSPECTION_EVAL_PRICE_LEDGER"])
	try {
		// Name one file as both, which the runner refuses before it reads either.
		Bun.env.INSPECTION_EVAL_LEDGER = "missing.sqlite"
		Bun.env.INSPECTION_EVAL_PRICE_LEDGER = "missing.sqlite"
		for (const planName of RELEASE_PLAN_NAMES) {
			await expect(runRelease(planName, true)).rejects.toThrow("separate read-only INSPECTION_EVAL_PRICE_LEDGER")
		}
	} finally {
		// Put the caller's two path settings back.
		restoreSettings()
	}
})
