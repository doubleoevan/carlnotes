// Check the limit rule of a release run: where a run stops, which limit it starts under and which limit resumes it.
import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { createEvalSpendRecord, readEvalSpendRecord } from "./inspectionEvalSpend"
import { saveReleaseProgress } from "./pythonRelease"
import { priceReleasePlan, type ReleaseSuite } from "./releasePlans"
import {
	addSettledCharges,
	captureOutput,
	countRefusedReservations,
	createReleaseRunPaths,
	createSuiteStub,
	RUST_SUITE_KEYS,
	runStubRelease,
	STUB_HOLD_CENTS,
} from "./releaseRunTestFixtures"

test("a suite that does not fit stops the run with nothing refused and prints what is left", async () => {
	const printedOutput = captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	// Leave room under 100 dollars for two one dollar suites and a 5 dollar hold, and none for a third suite.
	addSettledCharges(releaseRunPaths.spendRecordPath, "earlier", 1, 91.5)
	// Hold 50 cents for an earlier call that never settled, which the total counts.
	const earlierSpendRecord = createEvalSpendRecord(releaseRunPaths.spendRecordPath, 100)
	earlierSpendRecord.record({ id: "unsettled", status: "pending", costDollars: null }, STUB_HOLD_CENTS)
	earlierSpendRecord.close()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	const exitCode = await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub })
	// Stop before the third suite: 94 dollars spent, its one dollar estimate and 5 dollars for a hold reach the limit.
	expect(suiteStub.paidSuiteKeys).toEqual(RUST_SUITE_KEYS.slice(0, 2))
	expect(exitCode).toBe(1)
	expect(readEvalSpendRecord(releaseRunPaths.spendRecordPath)).toEqual({
		microdollars: 94_000_000,
		largestHoldMicrodollars: 500_000,
	})
	expect(countRefusedReservations(releaseRunPaths.spendRecordPath)).toBe(0)
	// Keep both completed results and count the other 22 suites as unfinished, which is never a pass.
	const releaseCheckpoint = await Bun.file(releaseRunPaths.progressPath).json()
	expect(Object.keys(releaseCheckpoint.results)).toEqual(suiteStub.paidSuiteKeys)
	expect(releaseCheckpoint.unfinished).toHaveLength(22)
	expect(releaseCheckpoint.isBarMet).toBe(false)
	// Print each unrun suite with its estimate, and the lowest limit that all 22 fit under.
	const unrunSuites = releaseCheckpoint.unfinished.map(({ key, estimate }: ReleaseSuite) => ({ key, estimate }))
	expect(printedOutput.loggedTables.at(-1)).toEqual(unrunSuites)
	expect(printedOutput.loggedLines).toContain(
		"Stopped before incremental/parcel-tracker with nothing refused. A stopped run is not a pass.",
	)
	expect(printedOutput.loggedLines).toContain("Limit that would finish the run 122")
})

test("a larger hold in the spend record leaves more room for the next suite's calls", async () => {
	captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	addSettledCharges(releaseRunPaths.spendRecordPath, "earlier", 1, 90)
	// Settle one call at a dollar after a 7 dollar hold, more than the 5 dollars that every suite leaves room for.
	const earlierSpendRecord = createEvalSpendRecord(releaseRunPaths.spendRecordPath, 100)
	earlierSpendRecord.record({ id: "long-prompt", status: "pending", costDollars: null }, 700)
	earlierSpendRecord.record({ id: "long-prompt", status: "succeeded", costDollars: 1 })
	earlierSpendRecord.close()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	// Stop before the second suite: 92 dollars spent, its one dollar estimate and a 7 dollar hold reach the limit.
	expect(await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub })).toBe(1)
	expect(suiteStub.paidSuiteKeys).toEqual(RUST_SUITE_KEYS.slice(0, 1))
	expect(countRefusedReservations(releaseRunPaths.spendRecordPath)).toBe(0)
})

test("the first run starts at one hundred dollars", async () => {
	captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	// Refuse a first run under any other limit, and under no limit, by the setting's name.
	for (const limitSetting of ["60", "61", "59", "99", "101", "200", "201", "", undefined]) {
		const releaseRun = runStubRelease({ releaseRunPaths, limitSetting, suiteStub })
		await expect(releaseRun).rejects.toThrow("INSPECTION_EVAL_LIMIT_DOLLARS must be")
	}
	// Exit before any paid read, any charge and any checkpoint.
	expect(suiteStub.paidSuiteKeys).toEqual([])
	expect(readEvalSpendRecord(releaseRunPaths.spendRecordPath).microdollars).toBe(0)
	expect(await Bun.file(releaseRunPaths.progressPath).exists()).toBe(false)
	// Start under exactly 100 dollars and read all 24 suites.
	await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub })
	expect(suiteStub.paidSuiteKeys).toHaveLength(24)
})

test("the owner resumes a stopped run under a higher limit", async () => {
	captureOutput()
	const savedLimitSetting = Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS
	const releaseRunPaths = await createReleaseRunPaths()
	const rustPlan = await priceReleasePlan("rust-release", releaseRunPaths.priceHistoryPath)
	// Keep the starting limit for a checkpoint whose next suite still fits under 100 dollars.
	await saveReleaseProgress(releaseRunPaths.progressPath, {}, rustPlan, [], undefined, "anthropicPremium")
	const startStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	const raisedLimitRun = runStubRelease({ releaseRunPaths, limitSetting: "122", suiteStub: startStub })
	await expect(raisedLimitRun).rejects.toThrow("INSPECTION_EVAL_LIMIT_DOLLARS must be 100 until a run stops")
	// Stop the run before its third suite.
	addSettledCharges(releaseRunPaths.spendRecordPath, "earlier", 1, 92)
	await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub: startStub })
	expect(startStub.paidSuiteKeys).toEqual(RUST_SUITE_KEYS.slice(0, 2))
	// Stop again under 100 dollars. The runner raises no limit and never changes the setting.
	const sameLimitStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	expect(await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub: sameLimitStub })).toBe(1)
	expect(sameLimitStub.paidSuiteKeys).toEqual([])
	expect(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS).toBe(savedLimitSetting)
	// Refuse a limit above the spend record's maximum, then resume under the limit that the stopped run printed.
	const resumeStub = createSuiteStub(releaseRunPaths.spendRecordPath, 122)
	const highLimitRun = runStubRelease({ releaseRunPaths, limitSetting: "201", suiteStub: resumeStub })
	await expect(highLimitRun).rejects.toThrow("at most 200")
	await runStubRelease({ releaseRunPaths, limitSetting: "122", suiteStub: resumeStub })
	// Read only the 22 unrun suites and finish the plan with nothing refused.
	expect(resumeStub.paidSuiteKeys).toEqual(rustPlan.slice(2).map((releaseSuite) => releaseSuite.key))
	const releaseCheckpoint = await Bun.file(releaseRunPaths.progressPath).json()
	expect(releaseCheckpoint.unfinished).toEqual([])
	expect(countRefusedReservations(releaseRunPaths.spendRecordPath)).toBe(0)
	// Score the Rust suites apart: each read mode counts three labels for each of its eight original fixtures.
	expect(
		releaseCheckpoint.independent.slice(-3).map((independentSuite: { key: string }) => independentSuite.key),
	).toEqual(RUST_SUITE_KEYS)
	expect(releaseCheckpoint.independent.every((independentSuite: { passed: boolean }) => independentSuite.passed)).toBe(
		true,
	)
	expect([releaseCheckpoint.full.units, releaseCheckpoint.incremental.units]).toEqual([24, 24])
})

test("a stopped run that left an earlier suite unfinished resumes under the limit that the run printed, even if a resume is interrupted", async () => {
	const printedOutput = captureOutput()
	// Price the first suite at 50 cents, so that the first suite alone still fits under 100 dollars after the stop.
	const [firstSuiteKey = ""] = RUST_SUITE_KEYS
	const releaseRunPaths = await createReleaseRunPaths({ [firstSuiteKey]: 0.5 })
	const rustPlan = await priceReleasePlan("rust-release", releaseRunPaths.priceHistoryPath)
	addSettledCharges(releaseRunPaths.spendRecordPath, "earlier", 1, 92)
	// Fail the first suite's read, read the next two suites and stop before the fourth.
	const startStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100, [firstSuiteKey])
	expect(await runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub: startStub })).toBe(1)
	expect(startStub.paidSuiteKeys).toEqual(RUST_SUITE_KEYS.slice(1))
	// Record the stop in the checkpoint, and print a limit that the 21 later suites and the first suite fit under.
	const stoppedCheckpoint = await Bun.file(releaseRunPaths.progressPath).json()
	expect(stoppedCheckpoint.stoppedBeforeSuiteKey).toBe("full/inventory-service")
	expect(stoppedCheckpoint.unfinished).toHaveLength(22)
	expect(printedOutput.loggedLines).toContain("Limit that would finish the run 121")
	// Resume under the printed limit, even though the first suite's retry alone fits under 100 dollars. Fail that retry.
	const interruptedStub = createSuiteStub(releaseRunPaths.spendRecordPath, 121, [firstSuiteKey])
	const interruptedRead = Promise.withResolvers<void>()
	const readUntilInterrupted: typeof interruptedStub.runReleaseSuite = (releaseSuite, isPlanOnly, ...readOptions) => {
		if (isPlanOnly || releaseSuite.key === firstSuiteKey) {
			return interruptedStub.runReleaseSuite(releaseSuite, isPlanOnly, ...readOptions)
		}
		// Leave the run waiting in the next suite's read, as if its process ended there.
		interruptedRead.resolve()
		return new Promise(() => {})
	}
	// Start the run without waiting for its end, which never comes.
	const interruptedSuiteStub = { ...interruptedStub, runReleaseSuite: readUntilInterrupted }
	void runStubRelease({ releaseRunPaths, limitSetting: "121", suiteStub: interruptedSuiteStub })
	await interruptedRead.promise
	// Resume again under the same limit. The interrupted run saved the first suite's failure and kept the stop.
	const resumeStub = createSuiteStub(releaseRunPaths.spendRecordPath, 121)
	await runStubRelease({ releaseRunPaths, limitSetting: "121", suiteStub: resumeStub })
	// Read the first suite again, then the 21 later suites, with nothing refused. Record no stop for the finished run.
	expect(resumeStub.paidSuiteKeys).toEqual([
		firstSuiteKey,
		...rustPlan.slice(3).map((releaseSuite) => releaseSuite.key),
	])
	const finishedCheckpoint = await Bun.file(releaseRunPaths.progressPath).json()
	expect(finishedCheckpoint.unfinished).toEqual([])
	expect(finishedCheckpoint.stoppedBeforeSuiteKey).toBeUndefined()
	expect(countRefusedReservations(releaseRunPaths.spendRecordPath)).toBe(0)
})

test("a refused checkpoint refuses every later run at any limit", async () => {
	captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	const rustPlan = await priceReleasePlan("rust-release", releaseRunPaths.priceHistoryPath)
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 200)
	// Save the checkpoint of a run that a refused reservation ended.
	const refusedSpend = { refused: true, microdollars: 99_999_999 }
	const blockedSuiteKeys = RUST_SUITE_KEYS.slice(0, 1)
	await saveReleaseProgress(
		releaseRunPaths.progressPath,
		{},
		rustPlan,
		blockedSuiteKeys,
		refusedSpend,
		"anthropicPremium",
	)
	// Refuse a run and a rehearsal under the starting limit, a higher limit and the maximum.
	for (const limitSetting of ["100", "122", "200"]) {
		const releaseRun = runStubRelease({ releaseRunPaths, limitSetting, suiteStub })
		await expect(releaseRun).rejects.toThrow("already refused a charge")
		const rehearsalRun = runStubRelease({ releaseRunPaths, limitSetting, suiteStub, isPlanOnly: true })
		await expect(rehearsalRun).rejects.toThrow("already refused a charge")
	}
	// Read no suite and take no charge.
	expect([suiteStub.paidSuiteKeys, suiteStub.plannedSuiteKeys]).toEqual([[], []])
	expect(readEvalSpendRecord(releaseRunPaths.spendRecordPath).microdollars).toBe(0)
})

test("a spend record that kept no hold for a charge starts no run", async () => {
	captureOutput()
	const releaseRunPaths = await createReleaseRunPaths()
	const suiteStub = createSuiteStub(releaseRunPaths.spendRecordPath, 100)
	// Settle one cheap charge and drop its hold, as in a spend record from before holds were kept.
	addSettledCharges(releaseRunPaths.spendRecordPath, "earlier", 1, 1)
	const spendDatabase = new Database(releaseRunPaths.spendRecordPath)
	spendDatabase.run("DROP TABLE admitted_holds")
	spendDatabase.close()
	// Name the setting that takes a new file, and read no suite.
	const releaseRun = runStubRelease({ releaseRunPaths, limitSetting: "100", suiteStub })
	await expect(releaseRun).rejects.toThrow("Set INSPECTION_EVAL_LEDGER to a new file")
	expect(suiteStub.paidSuiteKeys).toEqual([])
})
