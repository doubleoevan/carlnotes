// the release tests' shared stubs: temporary spend records, a stub read of one suite and a run of a plan on them
import { Database } from "bun:sqlite"
import { onTestFinished, spyOn } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { FixtureReport } from "./evaluateInspectionFixture"
import { createEvalSpendRecord } from "./inspectionEvalSpend"
import type { runSuite } from "./inspectionReleaseSuite"
import { runReleasePlan } from "./pythonRelease"
import { priceReleasePlan, RELEASE_PLAN_NAMES, type ReleasePlanName, type ReleaseSuite } from "./releasePlans"

// the hold that the stub suite takes for its one call, in cents
export const STUB_HOLD_CENTS = 50

// the keys of each language plan's own suites in run order
export const RUST_SUITE_KEYS = ["full/parcel-tracker", "full/tech-stack-rust", "incremental/parcel-tracker"]
export const JVM_SUITE_KEYS = ["full/order-fulfillment", "full/tech-stack-jvm", "incremental/order-fulfillment"]
export const PHP_SUITE_KEYS = ["full/recipe-marketplace", "full/tech-stack-php", "incremental/recipe-marketplace"]
export const CSHARP_SUITE_KEYS = ["full/clinic-scheduling", "full/tech-stack-dotnet", "incremental/clinic-scheduling"]
export const SWIFT_SUITE_KEYS = ["full/harbor-orders", "full/tech-stack-swift", "incremental/harbor-orders"]
export const RUBY_SUITE_KEYS = ["full/bike-rental", "full/tech-stack-ruby", "incremental/bike-rental"]

// the files of one release run, all in a temporary folder
type ReleaseRunPaths = { spendRecordPath: string; priceHistoryPath: string; progressPath: string }

// a stub read of one suite with the keys that the stub was asked to read
type SuiteStub = { paidSuiteKeys: string[]; plannedSuiteKeys: string[]; runReleaseSuite: typeof runSuite }

/**
 * Creates a temporary folder that the end of the test removes.
 */
export function createTemporaryFolder(): string {
	const temporaryFolder = mkdtempSync(join(tmpdir(), "release-plans-"))
	onTestFinished(() => rmSync(temporaryFolder, { recursive: true, force: true }))
	return temporaryFolder
}

/**
 * Adds settled charges of one price straight to a spend record, as if the stub's hold admitted each charge.
 */
export function addSettledCharges(
	spendRecordPath: string,
	namePrefix: string,
	chargeCount: number,
	chargeDollars: number,
): void {
	createEvalSpendRecord(spendRecordPath).close()
	const spendDatabase = new Database(spendRecordPath)
	const chargeMicrodollars = Math.round(chargeDollars * 1_000_000)
	// Write every charge in one transaction. A later call adds charges that the price history reads as newer.
	spendDatabase.transaction(() => {
		for (let i = 0; i < chargeCount; i++) {
			spendDatabase.run("INSERT INTO charges VALUES (?, ?, 0)", [`${namePrefix}-${i}`, chargeMicrodollars])
			spendDatabase.run("INSERT INTO admitted_holds VALUES (?, ?)", [`${namePrefix}-${i}`, STUB_HOLD_CENTS * 10_000])
		}
	})()
	spendDatabase.close()
}

/**
 * Counts the reservations that a spend record refused.
 */
export function countRefusedReservations(spendRecordPath: string): number {
	const spendDatabase = new Database(spendRecordPath, { readonly: true })
	const refusedReservations = spendDatabase.query("SELECT attempt_id FROM refused_reservations").all()
	spendDatabase.close()
	return refusedReservations.length
}

/**
 * Creates a spend record path and a price history whose checkpoint prices every suite at one dollar, or at the price
 * that the test names for the suite's key.
 */
export async function createReleaseRunPaths(suiteDollars: Record<string, number> = {}): Promise<ReleaseRunPaths> {
	const temporaryFolder = createTemporaryFolder()
	const spendRecordPath = join(temporaryFolder, "spend.sqlite")
	const priceHistoryPath = join(temporaryFolder, "prices.sqlite")
	// Settle a few two cent charges, so that each suite's own recorded cost decides its estimate.
	addSettledCharges(priceHistoryPath, "price", 3, 0.02)
	const releasePlans = await Promise.all(
		RELEASE_PLAN_NAMES.map((planName) => priceReleasePlan(planName, priceHistoryPath)),
	)
	const finishedReports = releasePlans
		.flat()
		.map((pricedSuite) => [
			pricedSuite.key,
			toFinishedReport({ ...pricedSuite, estimate: suiteDollars[pricedSuite.key] ?? 1 }),
		])
	await Bun.write(`${priceHistoryPath}.json`, JSON.stringify({ results: Object.fromEntries(finishedReports) }))
	return { spendRecordPath, priceHistoryPath, progressPath: `${spendRecordPath}.json` }
}

/**
 * Returns a finished report of three graded labels and no finding, which passes a suite's own bar.
 */
export function toFinishedReport({ fixtureName, mode, estimate }: ReleaseSuite): FixtureReport {
	return {
		fixtureName,
		readMode: mode,
		passEnding: "finished",
		receiptCount: 1,
		receiptDollars: estimate,
		setupDollars: 0,
		passedUnitCount: 3,
		unitCount: 3,
		unfinishedSubjects: [],
		unknownReceipts: 0,
		otherModelCallCount: 0,
		missedSymbols: [],
		flaggedCleanSymbols: [],
		unlabelledFindings: [],
		leftOutFindings: [],
		secretMarkerLeakCount: 0,
	} as unknown as FixtureReport
}

/**
 * Creates a stub read of one suite. A paid read holds 50 cents under the limit and settles at the suite's estimate. A
 * paid read of a failing key throws an error before it holds anything.
 */
export function createSuiteStub(
	spendRecordPath: string,
	limitDollars: number,
	failingSuiteKeys: string[] = [],
): SuiteStub {
	const paidSuiteKeys: string[] = []
	const plannedSuiteKeys: string[] = []
	const runReleaseSuite: typeof runSuite = async (releaseSuite, isPlanOnly) => {
		// Count a rehearsal or a check of a saved result apart from a paid read.
		if (isPlanOnly) {
			plannedSuiteKeys.push(releaseSuite.key)
			return undefined
		}
		if (failingSuiteKeys.includes(releaseSuite.key)) {
			throw new Error("The stub read failed")
		}
		// Open the spend record under the owner's limit, as a paid run does.
		paidSuiteKeys.push(releaseSuite.key)
		const spendRecord = createEvalSpendRecord(spendRecordPath, limitDollars)
		try {
			// Hold the maximum of the suite's one call, then settle the call at the suite's estimate.
			spendRecord.record({ id: releaseSuite.key, status: "pending", costDollars: null }, STUB_HOLD_CENTS)
			spendRecord.record({ id: releaseSuite.key, status: "succeeded", costDollars: releaseSuite.estimate })
		} finally {
			// Close the spend record even if the spend record refuses the hold.
			spendRecord.close()
		}
		return toFinishedReport(releaseSuite)
	}
	return { paidSuiteKeys, plannedSuiteKeys, runReleaseSuite }
}

type StubReleaseOptions = {
	releaseRunPaths: ReleaseRunPaths
	limitSetting: string | undefined
	suiteStub: SuiteStub
	isPlanOnly?: boolean
	planName?: ReleasePlanName
	checkCandidates?: (planName: ReleasePlanName) => Promise<void>
}

/**
 * Runs a plan with the stub suite under the limit that the test names as the owner's. The plan is Rust's and the
 * candidate check passes unless the test gives its own.
 */
export function runStubRelease({
	releaseRunPaths,
	limitSetting,
	suiteStub,
	isPlanOnly = false,
	planName = "rust-release",
	checkCandidates = async () => {},
}: StubReleaseOptions): Promise<number> {
	return runReleasePlan({
		planName,
		spendRecordPath: releaseRunPaths.spendRecordPath,
		priceHistoryPath: releaseRunPaths.priceHistoryPath,
		limitSetting,
		isPlanOnly,
		inspectionModel: "anthropicPremium",
		shouldRerunFailed: false,
		runReleaseSuite: suiteStub.runReleaseSuite,
		checkCandidates,
	})
}

/**
 * Captures the lines and tables that a run prints.
 */
export function captureOutput(): { loggedLines: string[]; loggedTables: unknown[] } {
	const loggedLines: string[] = []
	const loggedTables: unknown[] = []
	const logSpy = spyOn(console, "log").mockImplementation((...loggedValues: unknown[]) => {
		loggedLines.push(loggedValues.join(" "))
	})
	// Keep each table's rows as the run passed them, and keep a failed read's error line off the test output.
	const tableSpy = spyOn(console, "table").mockImplementation((tableRows: unknown) => {
		loggedTables.push(tableRows)
	})
	const errorSpy = spyOn(console, "error").mockImplementation(() => {})
	// Put the console back once the test ends.
	onTestFinished(() => {
		logSpy.mockRestore()
		tableSpy.mockRestore()
		errorSpy.mockRestore()
	})
	return { loggedLines, loggedTables }
}
