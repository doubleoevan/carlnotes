// Measure repeated fixture runs on the original release ledger.
import { rename, writeFile } from "node:fs/promises"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import { type FixtureReport, fixtureLabelsDigest } from "./evaluateInspectionFixture"
import { evaluationSpend, readEvalLimitDollars, withReleaseLedger } from "./inspectionEvalSpend"
import { loadNamedFixture } from "./inspectionFixtures"
import { runSuite } from "./inspectionReleaseSuite"
import { attemptSuite } from "./pythonRelease"
import {
	estimateCost,
	type ReleaseSuite,
	type ReleaseSuiteResult,
	readMeanReceiptDollars,
	toSuiteKey,
} from "./releasePlans"
import { passesFixture } from "./releaseScores"

const workerSuites = ["full/worker-deploys", "incremental/worker-deploys"]
export const reliabilitySuites = [...workerSuites, "full/freight-gateway/quality"]
const attemptsPerSuite = 3

// Count whole, independent attempts. Never pool labels or let two passes hide a missing third run.
export function passesReliabilityGate(attempts: readonly boolean[]): boolean {
	return attempts.length === attemptsPerSuite && attempts.filter(Boolean).length >= 2
}

type ReliabilityReference = {
	inspectionModel?: InspectionModel
	results: Record<string, ReleaseSuiteResult>
	plan: ReleaseSuite[]
	microdollars: number
}
async function reliabilityPlan(
	previous: ReliabilityReference,
	meanPrice: number,
	keys: readonly string[],
	inspectionModel?: InspectionModel,
): Promise<ReleaseSuite[]> {
	// Check all fixture revisions and predecessor selections before making a paid request.
	const plan: ReleaseSuite[] = []
	for (const key of keys) {
		const row = previous.plan.find((row) => row.key === key)
		const referenceReport = previous.results[key]
		// Keep each measured price bound to its original fixture and read mode.
		if (
			!row ||
			!referenceReport ||
			!("kind" in referenceReport) ||
			// Reject a mismatched read mode even on the same pinned fixture.
			key !== toSuiteKey(row.fixtureName, row.mode) ||
			referenceReport.fixtureName !== row.fixtureName ||
			referenceReport.readMode !== row.mode
		) {
			throw new Error(`Missing suite reference for ${key}`)
		}
		// Check the pinned tree and labels against the priced run.
		const fixture = await loadNamedFixture(row.fixtureName)
		const units = fixture.labels.plantedFindings.length + fixture.labels.cleanSymbols.length
		// Reject a changed label set even when its unit count is unchanged.
		if (
			fixture.commitSha !== referenceReport.commitSha ||
			units !== referenceReport.unitCount ||
			(referenceReport.labelsDigest && referenceReport.labelsDigest !== fixtureLabelsDigest(fixture.labels))
		) {
			throw new Error(`Fixture changed for ${key}`)
		}

		// A price reference can predate label digests. Its scores never enter the new gate.
		if (
			(previous.inspectionModel ?? referenceReport.usage.inspectionModel) !== inspectionModel ||
			(referenceReport.usage.inspectionModel && referenceReport.usage.inspectionModel !== inspectionModel)
		) {
			throw new Error(`Reliability requires the original model for ${key}`)
		}
		// Quote before dispatch, including a fresh predecessor on every paired run.
		await runSuite(row, true, inspectionModel)
		const estimate = estimateCost(referenceReport, meanPrice)
		plan.push({ ...row, estimate })
		console.log("Quote", key, estimate.toFixed(2), "each", (estimate * attemptsPerSuite).toFixed(2), "total")
	}

	return plan
}

function passedReliabilityRuns(plan: ReleaseSuite[], runs: ReliabilityRun[]): boolean {
	return (
		runs.every((run) => run.report) &&
		plan.every((suite) => passesReliabilityGate(runs.filter((run) => run.key === suite.key).map((run) => run.passed)))
	)
}

type ReliabilityRun = { key: string; attempt: number; passed: boolean; report?: FixtureReport; microdollars: number }

export async function measureReliabilityRun(
	row: ReleaseSuite,
	attempt: number,
	inspectionModel?: InspectionModel,
): Promise<ReliabilityRun> {
	// Collect the full report, including any missed labels, before advancing to the next attempt.
	const results: Record<string, ReleaseSuiteResult> = {}
	await attemptSuite(row, false, inspectionModel, results, [])
	const report = results[row.key]
	const spend = evaluationSpend()
	// Grade the fresh attempt alone using the original suite limits.
	const fixture = report && "kind" in report ? report : undefined
	const passed = !!fixture && !spend.refused && passesFixture(row, fixture, results)
	return { key: row.key, attempt, passed, report: fixture, microdollars: spend.microdollars }
}

// Use the largest prior charge for each read mode, counting the paired predecessor on every attempt.
export function workerPriceReference(
	previous: Pick<ReliabilityReference, "plan" | "microdollars"> & { runs: ReliabilityRun[] },
	meanPrice: number,
): ReliabilityReference {
	const results: Record<string, ReleaseSuiteResult> = {}
	for (const key of workerSuites) {
		const priorAttempts = previous.runs.filter((run) => run.key === key)
		if (priorAttempts.length !== attemptsPerSuite || priorAttempts.some((run) => !run.report)) {
			throw new Error(`Expected three priced attempts of ${key}`)
		}
		// Use the most expensive complete receipt history, including predecessor setup.
		for (const { report } of priorAttempts) {
			if (report && (!results[key] || estimateCost(report, meanPrice) > estimateCost(results[key], meanPrice))) {
				results[key] = report
			}
		}
	}
	return { results, plan: previous.plan, microdollars: previous.microdollars }
}

// Keep the original checkpoints read-only, sharing the same ledger across both release checks.
export async function runReliabilityGate(
	planOnly: boolean,
	inspectionModel?: InspectionModel,
	workerOnly = false,
): Promise<number> {
	const ledger = Bun.env.INSPECTION_EVAL_LEDGER
	const reference = Bun.env.INSPECTION_EVAL_REFERENCE
	if (!ledger || !reference || !Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS) {
		throw new Error("Set the ledger, limit and price reference")
	}
	// Enforce the approved ceiling before opening the ledger.
	if (readEvalLimitDollars(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS) > 85) {
		throw new Error("The reliability gate shares the $85 release limit")
	}
	// Keep the reference check and every measurement under one ledger owner.
	const run = (): Promise<number> =>
		measureReliability(ledger, reference, planOnly, workerOnly, inspectionModel ?? defaultInspectionModel())
	return planOnly ? run() : withReleaseLedger(ledger, run)
}

async function measureReliability(
	ledger: string,
	reference: string,
	planOnly: boolean,
	workerOnly: boolean,
	inspectionModel?: InspectionModel,
): Promise<number> {
	// Match the reference to the existing ledger before quoting the suites.
	const meanPrice = readMeanReceiptDollars(ledger)
	const saved = await Bun.file(reference).json()
	const previous: ReliabilityReference = workerOnly ? workerPriceReference(saved, meanPrice) : saved
	const initial = evaluationSpend()
	if (initial.microdollars !== previous.microdollars) {
		throw new Error("Expected the current ledger's last checkpoint")
	}

	const plan = await reliabilityPlan(
		previous,
		meanPrice,
		workerOnly ? workerSuites : reliabilitySuites,
		inspectionModel,
	)
	const estimate = plan.reduce((total, row) => total + row.estimate * attemptsPerSuite, 0)
	console.log("Estimated total", estimate.toFixed(2), "starting ledger", initial.microdollars)
	if (planOnly) {
		return 0
	}

	// Keep the raw measurements and decision for each attempt, even on failure or refusal.
	const output = workerOnly ? `${ledger}.worker-reliability.json` : `${ledger}.reliability.json`
	const runs: ReliabilityRun[] = []
	await writeFile(output, JSON.stringify({ initial, plan, runs, isBarMet: false }), { flag: "wx" })
	// Run every suite once per round and save progress after each result.
	for (let attempt = 1; attempt <= attemptsPerSuite; attempt++) {
		for (const row of plan) {
			const run = await measureReliabilityRun(row, attempt, inspectionModel)
			runs.push(run)
			const { passed, report: fixture } = run
			const spend = evaluationSpend()
			// Block release on a missing result or refused reservation even if the other two attempts passed.
			const isBarMet = !spend.refused && passedReliabilityRuns(plan, runs)
			await Bun.write(`${output}.tmp`, JSON.stringify({ initial, plan, runs, isBarMet, ...spend }, null, 2))
			await rename(`${output}.tmp`, output)
			console.log(
				"Run",
				attempt,
				row.key,
				passed,
				fixture?.passedUnitCount,
				fixture?.unitCount,
				"extras",
				fixture?.unlabelledFindings.length,
				"ledger",
				spend.microdollars,
			)
			// Stop on a refused reservation after saving the attempt.
			if (spend.refused) {
				return 1
			}
			// Accept a complete set only after its final checkpoint is durable.
			if (isBarMet) {
				return 0
			}
		}
	}
	return 1
}
