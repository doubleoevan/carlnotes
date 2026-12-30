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
	type ReleaseSuiteResult,
	readCommittedReports,
	type TechStackReport,
	toSuiteKey,
} from "./releasePlans"
import {
	addSettledCharges,
	CSHARP_SUITE_KEYS,
	captureOutput,
	createReleaseRunPaths,
	createSuiteStub,
	createTemporaryFolder,
	JVM_SUITE_KEYS,
	PHP_SUITE_KEYS,
	RUBY_SUITE_KEYS,
	RUST_SUITE_KEYS,
	runStubRelease,
	SWIFT_SUITE_KEYS,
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

type SuiteResults = Record<string, ReleaseSuiteResult>

// Return a result for each suite of a plan, all passing. The committed results of both read modes pass the release
// gate.
async function toPassingResults(releasePlan: ReleaseSuite[]): Promise<SuiteResults> {
	const passingResults: SuiteResults = Object.fromEntries(
		releasePlan.map((releaseSuite) => [
			releaseSuite.key,
			releaseSuite.fixtureName.startsWith("tech-stack") ? toTechStackReport() : toFinishedReport(releaseSuite),
		]),
	)
	// Take the committed result of each suite that has one.
	for (const readMode of ["full", "incremental"] as const) {
		for (const committedReport of await readCommittedReports(readMode)) {
			passingResults[toSuiteKey(committedReport.fixtureName, readMode)] = committedReport as ReleaseSuiteResult
		}
	}
	return passingResults
}

// the plan of each language that has suites of its own, with their keys
const languagePlans: [ReleasePlanName, string[]][] = [
	["rust-release", RUST_SUITE_KEYS],
	["jvm-release", JVM_SUITE_KEYS],
	["php-release", PHP_SUITE_KEYS],
	["csharp-release", CSHARP_SUITE_KEYS],
	["ruby-release", RUBY_SUITE_KEYS],
	["swift-release", SWIFT_SUITE_KEYS],
]

test.each(languagePlans)(
	"the %s plan runs its own suites first and the Python plan keeps its order",
	async (planName, planSuiteKeys) => {
		const { priceHistoryPath } = await createReleaseRunPaths()
		const pythonPlan = await priceReleasePlan("python-release", priceHistoryPath)
		const languagePlan = await priceReleasePlan(planName, priceHistoryPath)
		// List the full read, the Tech Stack fixture and the pair of the plan before every suite of the Python plan.
		expect(languagePlan.slice(0, 3).map((releaseSuite) => releaseSuite.key)).toEqual(planSuiteKeys)
		expect(languagePlan.slice(3)).toEqual(pythonPlan)
		// Keep the Python plan's 21 suites in the order that the plan had before the other plans.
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
	},
)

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
	// Price the suites of the other languages from the same references.
	for (const planName of ["jvm-release", "php-release", "csharp-release", "ruby-release", "swift-release"] as const) {
		const [fullReadSuite, , incrementalPairSuite] = await priceReleasePlan(planName, priceHistoryPath)
		expect([fullReadSuite?.estimate, incrementalPairSuite?.estimate]).toEqual([
			4.5,
			suiteEstimates["incremental/parcel-tracker"],
		])
	}
})

test.each(languagePlans)(
	"a failed candidate check stops a run of the %s plan before any paid read",
	async (planName) => {
		captureOutput()
		const releaseRunPaths = await createReleaseRunPaths()
		const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
		// Fail the unpaid check of the planted candidates, and keep the name of each plan that the check receives.
		const checkedPlanNames: ReleasePlanName[] = []
		const checkCandidates = async (planName: ReleasePlanName): Promise<void> => {
			checkedPlanNames.push(planName)
			throw new Error("The fixture lost a candidate")
		}
		const releaseRun = runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub, planName, checkCandidates })
		await expect(releaseRun).rejects.toThrow("The fixture lost a candidate")
		// Check the plan once, then read no suite, take no charge and save no checkpoint.
		expect(checkedPlanNames).toEqual([planName])
		expect([suiteStub.paidSuiteKeys, suiteStub.plannedSuiteKeys]).toEqual([[], []])
		expect(readEvalSpendRecord(releaseRunPaths.spendRecordPath).microdollars).toBe(0)
		expect(await Bun.file(releaseRunPaths.progressPath).exists()).toBe(false)
	},
)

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

// the test above checks the Rust plan
test.each(languagePlans.slice(1))(
	"a suite of the %s plan that misses an issue or an action fails apart from the release gate's counts",
	async (planName, planSuiteKeys) => {
		const releaseRunPaths = await createReleaseRunPaths()
		const releasePlan = await priceReleasePlan(planName, releaseRunPaths.priceHistoryPath)
		const noSpend = { refused: false, microdollars: 0 }
		const saveProgress = (suiteResults: SuiteResults): ReturnType<typeof saveReleaseProgress> =>
			saveReleaseProgress(releaseRunPaths.progressPath, suiteResults, releasePlan, [], noSpend, "anthropicPremium")
		// Start from a run that passes every bar.
		const passingResults = await toPassingResults(releasePlan)
		const passingProgress = await saveProgress(passingResults)
		expect(passingProgress.isBarMet).toBe(true)
		// Miss one planted issue or one action in one suite of the language at a time.
		const missedIssue = { passedUnitCount: 2, missedSymbols: ["StockCounter.listLowStock"] }
		const missedAction = { passedUnitCount: 2, found: 2, isBarMet: false }
		for (const suiteKey of planSuiteKeys) {
			const missedCounts = suiteKey.startsWith("full/tech-stack") ? missedAction : missedIssue
			const missedReport = { ...passingResults[suiteKey], ...missedCounts } as ReleaseSuiteResult
			const failedProgress = await saveProgress({ ...passingResults, [suiteKey]: missedReport })
			// Fail the whole run for that suite alone, with the release gate's counts of both read modes unchanged.
			expect(failedProgress.isBarMet).toBe(false)
			expect(
				failedProgress.independent
					.filter((independentSuite) => !independentSuite.passed)
					.map((independentSuite) => independentSuite.key),
			).toEqual([suiteKey])
			expect([failedProgress.full, failedProgress.incremental]).toEqual([
				passingProgress.full,
				passingProgress.incremental,
			])
			// Show the failed suite's counts in the result file.
			const releaseCheckpoint = await Bun.file(releaseRunPaths.progressPath).json()
			expect(releaseCheckpoint.results[suiteKey]).toMatchObject(missedCounts)
		}
	},
)

test("a rehearsal prints every plan with its estimates and makes no paid call", async () => {
	const fetchSpy = refuseRequests()
	const printedOutput = captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	expect(await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub, isPlanOnly: true })).toBe(0)
	// Print the Python plan's 21 suites and the 24 of each other plan, each plan with its total.
	const [pythonPlan, ...printedLanguagePlans] = printedOutput.loggedTables as ReleaseSuite[][]
	expect(printedOutput.loggedLines.slice(0, 16)).toEqual([
		"Plan python-release",
		"Estimated total 21.00",
		"Plan rust-release",
		"Estimated total 24.00",
		"Plan jvm-release",
		"Estimated total 24.00",
		"Plan php-release",
		"Estimated total 24.00",
		"Plan csharp-release",
		"Estimated total 24.00",
		"Plan ruby-release",
		"Estimated total 24.00",
		"Plan swift-release",
		"Estimated total 24.00",
		"Plan component-release",
		"Estimated total 24.00",
	])
	expect(pythonPlan).toHaveLength(21)
	for (const [planIndex, [, planSuiteKeys]] of languagePlans.entries()) {
		const printedPlan = printedLanguagePlans[planIndex]
		expect(printedPlan?.slice(0, 3).map((releaseSuite) => releaseSuite.key)).toEqual(planSuiteKeys)
		expect(printedPlan?.slice(3)).toEqual(pythonPlan ?? [])
	}
	// Rehearse every suite of the selected Rust plan with no paid read, no request, no charge and no checkpoint.
	expect(suiteStub.plannedSuiteKeys).toEqual(printedLanguagePlans[0]?.map((releaseSuite) => releaseSuite.key) ?? [])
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
