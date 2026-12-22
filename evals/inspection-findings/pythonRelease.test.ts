import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type FixtureReport, fixtureLabelsDigest } from "./evaluateInspectionFixture"
import { fixtureReadPlan } from "./inspectionEvalPolicy"
import { createEvalSpendRecord, withReleaseLedger } from "./inspectionEvalSpend"
import { loadNamedFixture } from "./inspectionFixtures"
import { passesReliabilityGate, runReliabilityGate, workerPriceReference } from "./inspectionReliability"
import { checkInventoryCandidates } from "./pythonCandidates"
import { failedSuites, priceSuites, resumeResults, saveReleaseProgress } from "./pythonRelease"
import { TECH_STACK_FIXTURES } from "./techStackEval"

test("quote each worker mode from its costliest attempt including the paired read", () => {
	const runs = ["full/worker-deploys", "incremental/worker-deploys"].flatMap((key, index) =>
		[0.14, 0.31, 0.12].map((receiptDollars, attempt) => ({
			key,
			attempt: attempt + 1,
			passed: false,
			microdollars: receiptDollars * 1e6,
			report: { receiptDollars, receiptCount: 3, setupDollars: index && attempt === 2 ? 0.6 : 0 } as FixtureReport,
		})),
	)
	// Use failed attempts to price the next rounds without importing any verdicts.
	const previous = { plan: [], microdollars: 1_200_000, runs }
	const { results } = workerPriceReference(previous, 0.02)
	expect(results["full/worker-deploys"]).toBe(runs[1]?.report)
	expect(results["incremental/worker-deploys"]).toBe(runs[5]?.report)
	expect(() => workerPriceReference({ ...previous, runs: runs.slice(1) }, 0.02)).toThrow("three priced attempts")
})

test("reject reliability limits above the authorized ledger before reading fixtures or spending", async () => {
	const settings = ["INSPECTION_EVAL_LEDGER", "INSPECTION_EVAL_REFERENCE", "INSPECTION_EVAL_LIMIT_DOLLARS"]
	const saved = settings.map((name) => Bun.env[name])
	try {
		// Point to nonexistent evidence so the guard must run first.
		Bun.env.INSPECTION_EVAL_LEDGER = "missing.sqlite"
		Bun.env.INSPECTION_EVAL_REFERENCE = "missing.json"
		Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS = "86"
		await expect(runReliabilityGate(true)).rejects.toThrow("$85")
	} finally {
		// Restore the caller's settings even on failure.
		for (const [index, name] of settings.entries()) {
			const value = saved[index]
			// Preserve the distinction between missing and empty settings.
			if (value === undefined) {
				delete Bun.env[name]
			} else {
				Bun.env[name] = value
			}
		}
	}
})

test("reliability requires three independent results and at least two entire passes", () => {
	// Never stop after two successes or substitute a fourth attempt.
	expect(passesReliabilityGate([true, true])).toBe(false)
	expect(passesReliabilityGate([true, true, false, true])).toBe(false)
	expect(passesReliabilityGate([false, true, false])).toBe(false)
	expect(passesReliabilityGate([false, true, true])).toBe(true)
	expect(passesReliabilityGate([true, true, true])).toBe(true)
})

test("quote all fixtures from recorded receipts before the Python and paired suites", async () => {
	const full = await Bun.file("evals/results/inspection-findings.json").json()
	const paired = await Bun.file(
		"evals/results/scoped-reads/inspection-findings-anthropic-premium-incremental.json",
	).json()
	const plan = priceSuites(full.fixtureReports, paired.fixtureReports, 0.02)
	expect(plan).toHaveLength(21)
	expect(plan.slice(0, 3).map((row) => row.key)).toEqual([
		"full/inventory-service",
		"full/tech-stack-python",
		"incremental/inventory-service",
	])
	// Require positive, unique prices and all eight predecessors before other full reads.
	expect(new Set(plan.map((row) => row.key)).size).toBe(plan.length)
	expect(plan.every((row) => row.estimate > 0)).toBe(true)
	expect(plan.slice(2, 10).every((row) => row.mode === "incremental")).toBe(true)
	expect(() => priceSuites(full.fixtureReports, paired.fixtureReports, 0)).toThrow()
	// Preserve the first completed fixture when the next reservation is refused.
	const dir = mkdtempSync(join(tmpdir(), "python-inspection-"))
	try {
		const path = join(dir, "scores.json")
		const prior = {
			"full/inventory-service": full.fixtureReports.find(
				(row: { fixtureName: string }) => row.fixtureName === "inventory-service",
			),
		}
		const inventory = prior["full/inventory-service"]
		inventory.labelsDigest = fixtureLabelsDigest((await loadNamedFixture("inventory-service")).labels)
		await saveReleaseProgress(path, prior, plan, [], undefined, "anthropicPremium")
		// Reuse only results graded against the same model.
		expect(await resumeResults(path, false, false, plan, "anthropicPremium")).toEqual(prior)
		await expect(resumeResults(path, false, false, plan, "anthropicStandard")).rejects.toThrow(
			"original inspection model",
		)
		const saved = await Bun.file(path).json()
		// Reject changed labels even when the tree, mode and model stayed identical.
		const stale = { ...saved, results: { "full/inventory-service": { ...inventory, labelsDigest: "old" } } }
		await Bun.write(path, JSON.stringify(stale))
		await expect(resumeResults(path, false, false, plan, "anthropicPremium")).rejects.toThrow("fixture revision")
		// Resume from the atomic result and retain unfinished prices.
		const report = await saveReleaseProgress(path, saved.results, plan, ["full/tech-stack-python"], {
			microdollars: 59999999,
			refused: true,
		})
		expect(report.isBarMet).toBe(false)
		expect(report.unfinished).toEqual(plan.slice(1))
		expect((await Bun.file(path).json()).results).toEqual(prior)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test("independent Go suites cannot pass with a left-out finding", async () => {
	const dir = mkdtempSync(join(tmpdir(), "go-completeness-"))
	try {
		const full = await Bun.file("evals/results/inspection-findings.json").json()
		const name = "freight-gateway/quality"
		const report = full.fixtureReports[0]
		// Keep all other bars green and introduce a single left-out finding.
		const row = { key: `full/${name}`, mode: "full" as const, fixtureName: name, estimate: 1 }
		const complete = {
			...report,
			fixtureName: name,
			kind: "quality",
			passEnding: "finished",
			passedUnitCount: report.unitCount,
			unfinishedSubjects: [],
			unknownReceipts: 0,
			otherModelCallCount: 0,
			missedSymbols: [],
			flaggedCleanSymbols: [],
			unlabelledFindings: [],
			secretMarkerLeakCount: 0,
			changedPathRead: true,
		}
		for (const leftOutFindings of [[], [{ symbolName: "missing" }]]) {
			// Change only the left-out list in the two independent gate decisions.
			const result = { ...complete, leftOutFindings }
			const saved = await saveReleaseProgress(join(dir, "results.json"), { [row.key]: result }, [row], [])
			expect(saved.independent.find((entry) => entry.name === name)?.passed).toBe(!leftOutFindings.length)
		}
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test("reject stale package fixtures and mismatched read modes before resuming", async () => {
	const dir = mkdtempSync(join(tmpdir(), "release-identity-"))
	const path = join(dir, "reports.json")
	const row = { key: "full/tech-stack-python", fixtureName: "tech-stack-python", mode: "full" as const, estimate: 1 }
	try {
		for (const readMode of ["full", "incremental"]) {
			// Preserve the on-disk report for diagnosis even when resumption fails.
			const digest = readMode === "full" ? "previous" : TECH_STACK_FIXTURES["tech-stack-python"].digest
			const results = { [row.key]: { fixtureName: row.fixtureName, readMode, digest } }
			await Bun.write(path, JSON.stringify({ results, inspectionModel: "anthropicStandard" }))
			await expect(resumeResults(path, false, false, [row], "anthropicStandard")).rejects.toThrow("fixture revision")
			// Do not replace the older attempt while validating it.
			expect((await Bun.file(path).json()).results).toEqual(results)
		}
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test("separate processes share reservations, including after restart", async () => {
	const dir = mkdtempSync(join(tmpdir(), "python-allowance-"))
	const path = join(dir, "allowance.sqlite")
	const ledger = createEvalSpendRecord(path, 60)
	try {
		ledger.record({ id: "held", status: "pending", costDollars: null }, 5800)
		const script =
			'import {createEvalSpendRecord} from "./evals/inspection-findings/inspectionEvalSpend"; const ledger=createEvalSpendRecord(Bun.argv[1],60);try{ledger.record({id:Bun.argv[2],status:"pending",costDollars:null},100)}catch{process.exitCode=9}finally{ledger.close()}'
		// Admit only one of two competing reservations.
		const codes = await Promise.all(
			["left", "right"].map(
				(id) => Bun.spawn([process.execPath, "-e", script, path, id], { stdout: "ignore", stderr: "ignore" }).exited,
			),
		)
		expect(codes.sort()).toEqual([0, 9])
		expect(ledger.totalMicrodollars()).toBe(59000000)
		ledger.close()
		// Keep outstanding attempts charged until their actual receipts arrive.
		const resumed = createEvalSpendRecord(path, 60)
		expect(() => resumed.record({ id: "blocked", status: "pending", costDollars: null }, 100)).toThrow()
		expect(resumed.totalMicrodollars()).toBe(59000000)
		resumed.close()
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test("the inventory pair follows a removed re-export under the production allowance", async () => {
	const fixture = await loadNamedFixture("inventory-service")
	await checkInventoryCandidates(fixture)
	const { decision } = await fixtureReadPlan("inventory-service", fixture.snapshotFiles, "performance")
	expect(decision.mode).toBe("incremental")
	expect(decision.paths).toEqual(["app/__init__.py", "app/db.py"])
})

test("price every failed attempt again without rerunning a passing peer or dropping predecessor costs", async () => {
	const full = await Bun.file("evals/results/inspection-findings.json").json()
	const plan = priceSuites(full.fixtureReports, full.fixtureReports, 0.02).filter(
		(row) => row.mode === "incremental" && ["model-calls", "worker-deploys", "quality-store"].includes(row.fixtureName),
	)
	// Include a missed issue and a control with a perfect score but an extra finding.
	const results = Object.fromEntries(
		plan.map((row) => [
			row.key,
			{
				...full.fixtureReports.find((report: { fixtureName: string }) => report.fixtureName === row.fixtureName),
				receiptDollars: 0.25,
				setupDollars: 0.5,
				receiptCount: 10,
			},
		]),
	)
	expect(failedSuites(plan, results, 0.05)).toEqual([])
	results["incremental/quality-store"].missedSymbols = ["unreached"]
	results["incremental/model-calls"].unlabelledFindings = [{}]
	// Charge the mean price floor and a separate setup cost for each new attempt.
	const retries = failedSuites(plan, results, 0.05)
	expect(retries.map((row) => [row.key, row.estimate])).toEqual([
		["incremental/model-calls", 1],
		["incremental/quality-store", 1],
	])
	expect(results["incremental/model-calls"].unlabelledFindings).toHaveLength(1)
})

test("a competing release cannot overwrite saved progress and a failed run releases the lock", async () => {
	const dir = mkdtempSync(join(tmpdir(), "python-checkpoint-"))
	const path = join(dir, "ledger.sqlite")
	try {
		// Use disposable files to check overlap and automatic release.
		await Bun.write(path, "")
		await expect(
			withReleaseLedger(path, async () => {
				await expect(withReleaseLedger(path, async () => 2)).rejects.toThrow(/locked|busy/i)
				throw new Error("interrupted release")
			}),
		).rejects.toThrow("interrupted release")
		expect(await withReleaseLedger(path, async () => 1)).toBe(1)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})
