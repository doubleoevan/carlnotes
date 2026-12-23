// Measure one change to verification. Retain only completed attempts when the owner extends the same gate.
import { rename, writeFile } from "node:fs/promises"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { canDecideFinding } from "@carlnotes/models/inspectionDecisionModel"
import { type FixtureReport, fixtureLabelsDigest } from "./evaluateInspectionFixture"
import { evaluationSpend, withReleaseLedger } from "./inspectionEvalSpend"
import { loadNamedFixture, PERFORMANCE_CONTROL_FIXTURE_NAMES } from "./inspectionFixtures"
import { runSuite } from "./inspectionReleaseSuite"
import { measureReliabilityRun, passesReliabilityGate } from "./inspectionReliability"
import { checkInventoryCandidates } from "./pythonCandidates"
import { completeRelease } from "./pythonRelease"
import {
	estimateCost,
	priceSuites,
	type ReleaseSuite,
	type ReleaseSuiteResult,
	readMeanReceiptDollars,
} from "./releasePlans"
import { failedSuites, passesFixture } from "./releaseScores"

const workerKey = "full/worker-deploys"

type WorkerRun = Awaited<ReturnType<typeof measureReliabilityRun>>
type GateReference = { results: Record<string, ReleaseSuiteResult> }
type WorkerReference = { microdollars: number; runs: WorkerRun[] }

/** Price the changed steps from the recorded mean receipt. Fable's input and output rates are twice Opus's. */
export function quoteDecisionRead(report: ReleaseSuiteResult, meanPrice: number): number {
	const recorded = report.receiptDollars + report.setupDollars
	if (!("kind" in report)) {
		return Math.ceil(recorded * 100) / 100
	}
	const count = report.foundSymbols.length + report.unlabelledFindings.length
	const control = PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(report.fixtureName)
	// The previous full pass paid for guidance only on control fixtures. Include the paired setup too.
	const ratio = report.kind === "security" ? 1 : 2
	const additional = (control ? ratio - 1 : ratio) + (report.readMode === "incremental" ? ratio - 1 : 0)
	// Round at ledger precision before rounding the quote up to cents.
	const microdollars = Math.round((recorded + count * additional * meanPrice) * 1_000_000)
	return Math.ceil(microdollars / 10_000) / 100
}

// Validate the same 21 pinned fixtures before quoting either generation of the guidance route.
export async function quoteReleaseSuites(
	previous: GateReference,
	inspectionModel: InspectionModel,
	meanPrice: number,
	priceSource: "discovery" | "guidance",
): Promise<ReleaseSuite[]> {
	const reports = Object.values(previous.results)
	const forMode = (mode: string): ReleaseSuiteResult[] => reports.filter((report) => report.readMode === mode)
	const plan = priceSuites(forMode("full"), forMode("incremental"), meanPrice)
	if (plan.length !== 21 || reports.length !== plan.length) {
		throw Error("Missing 21-suite price reference")
	}
	// Verify all immutable inputs without paying for a single model turn.
	const includesGuidance = priceSource === "guidance"
	await checkInventoryCandidates(await loadNamedFixture("inventory-service"))
	for (const row of plan) {
		const prior = previous.results[row.key]
		if (!prior || prior.fixtureName !== row.fixtureName || prior.readMode !== row.mode) {
			throw Error(`Mismatched price reference for ${row.key}`)
		}
		// Require a settled price when the receipts already include guidance.
		if (includesGuidance && prior.passEnding !== "finished") {
			throw Error(`Missing completed price reference for ${row.key}`)
		}
		// Verify pinned revisions and maps before printing the quote.
		await runSuite(row, true, inspectionModel, includesGuidance ? prior : undefined)
		row.estimate = includesGuidance ? estimateCost(prior, meanPrice) : quoteDecisionRead(prior, meanPrice)
		console.log("Quote", row.key, row.estimate.toFixed(2))
	}
	return plan
}

async function quotePlan(
	previous: GateReference,
	workers: WorkerReference,
	inspectionModel: InspectionModel,
	meanPrice: number,
): Promise<{ plan: ReleaseSuite[]; worker: ReleaseSuite }> {
	const plan = await quoteReleaseSuites(previous, inspectionModel, meanPrice, "discovery")
	const fixture = await loadNamedFixture("worker-deploys")
	const priced = workers.runs.filter((run) => run.key === workerKey).map((run) => run.report)
	const full = plan.find((row) => row.key === workerKey)
	// Demand the exact tree, labels and discovery model before starting the three independent attempts.
	function matches(report: FixtureReport | undefined): report is FixtureReport {
		return (
			!!report &&
			report.commitSha === fixture.commitSha &&
			report.labelsDigest === fixtureLabelsDigest(fixture.labels) &&
			report.usage.inspectionModel === inspectionModel
		)
	}
	// Refuse a partial or differently priced reference.
	if (!full || priced.length !== 3 || !priced.every(matches)) {
		throw Error("Worker reference does not match this release")
	}
	const worker = { ...full, estimate: Math.max(...priced.map((report) => quoteDecisionRead(report, meanPrice))) }
	return { worker, plan }
}

/** Keep the owner lock across both phases. A failed attempt still gets a durable report. */
export async function runDecisionGate(planOnly: boolean, inspectionModel: InspectionModel): Promise<number> {
	const ledger = Bun.env.INSPECTION_EVAL_LEDGER
	const reference = Bun.env.INSPECTION_EVAL_REFERENCE
	const limit = Number(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS)
	// isolate the fresh evidence run from continuation and worker sampling
	if (limit === 160 && ledger && reference === `${ledger}.guidance-gate-130.json`) {
		const run = (): Promise<number> => runEvidenceGate(ledger, reference, inspectionModel, planOnly)
		return planOnly ? run() : withReleaseLedger(ledger, run)
	}
	if (!ledger || !reference || (limit !== 100 && limit !== 130)) {
		throw Error("Set the existing ledger, its release reference and the approved $100, $130 or $160 limit")
	}
	// Lock the starting balance before reserving any work.
	const run = async (): Promise<number> => {
		const initial = evaluationSpend()
		const workers: WorkerReference = await Bun.file(`${ledger}.worker-reliability.json`).json()
		// Continue a refused gate only under its approved higher cap.
		if (limit === 130) {
			return continueDecisionGate(ledger, reference, inspectionModel, planOnly)
		}
		if (initial.refused || initial.microdollars !== workers.microdollars) {
			throw Error("The six worker attempts must match the current ledger")
		}
		// Quote both phases on the same settled price history.
		const { plan, worker } = await quotePlan(
			await Bun.file(reference).json(),
			workers,
			inspectionModel,
			readMeanReceiptDollars(ledger),
		)
		const total = plan.reduce((sum, row) => sum + row.estimate, 3 * worker.estimate)
		console.log(
			"Worker sample",
			worker.estimate.toFixed(2),
			"each. Total with gate",
			total.toFixed(2),
			"starting ledger",
			initial.microdollars,
		)
		if (planOnly) {
			return 0
		}
		return measureDecisions(ledger, worker, plan, inspectionModel)
	}
	return planOnly ? run() : withReleaseLedger(ledger, run)
}

// price the fresh gate from the same model routes, without carrying forward any verdicts
async function runEvidenceGate(
	ledger: string,
	reference: string,
	inspectionModel: InspectionModel,
	planOnly: boolean,
): Promise<number> {
	const previous: SavedGuidanceGate = await Bun.file(reference).json()
	const initial = evaluationSpend()
	// reject incomplete or stale reference prices
	const isComplete = !previous.refused && !previous.unfinished.length
	const isCurrent = previous.inspectionModel === inspectionModel && initial.microdollars === previous.microdollars
	if (initial.refused || !isComplete || !isCurrent) {
		throw Error("The completed guidance gate must match the discovery model and the settled ledger")
	}
	// validate the complete pinned suite before spending anything
	const mean = readMeanReceiptDollars(ledger)
	const plan = await quoteReleaseSuites(previous, inspectionModel, mean, "guidance")
	console.log(
		"Total",
		plan.reduce((sum, row) => sum + row.estimate, 0).toFixed(2),
		"starting ledger",
		initial.microdollars,
	)
	if (planOnly) {
		return 0
	}
	// reserve a separate output once and start every fixture from scratch
	const output = `${ledger}.evidence-gate-160.json`
	const results: GateReference["results"] = {}
	await writeFile(output, JSON.stringify({ initial, plan, results, isBarMet: false }), { flag: "wx" })
	const release = await completeRelease(plan, output, results, false, inspectionModel)
	return release === 0 && !failedSuites(plan, results, mean).length ? 0 : 1
}

async function measureDecisions(
	ledger: string,
	worker: ReleaseSuite,
	plan: ReleaseSuite[],
	inspectionModel: InspectionModel,
): Promise<number> {
	const sample = `${ledger}.guidance-workers.json`
	const gate = `${ledger}.guidance-gate.json`
	const runs: WorkerRun[] = []
	const initial = evaluationSpend()
	// Reserve both output paths before the first charge.
	await writeFile(sample, JSON.stringify({ initial, worker, runs, isBarMet: false }), { flag: "wx" })
	await writeFile(gate, JSON.stringify({ initial, plan, results: {}, isBarMet: false }), { flag: "wx" })
	let passed = false
	for (let attempt = 1; attempt <= 3; attempt++) {
		const result = await measureReliabilityRun(worker, attempt, inspectionModel)
		runs.push(result)
		const spend = evaluationSpend()
		passed = !spend.refused && runs.every((row) => row.report) && passesReliabilityGate(runs.map((row) => row.passed))
		// Finish every attempt even if the first two agree. Preserve the immutable sample separately.
		await Bun.write(`${sample}.tmp`, JSON.stringify({ initial, worker, runs, isBarMet: passed, ...spend }, null, 2))
		await rename(`${sample}.tmp`, sample)
		console.log("Worker attempt", attempt, result.passed, result.report?.passedUnitCount, spend.microdollars)
		if (spend.refused) {
			return 1
		}
	}
	// Every fixture needs a new read under the shared guidance rule.
	const release = await completeRelease(plan, gate, {}, false, inspectionModel)
	return passed && release === 0 ? 0 : 1
}

type SavedGuidanceGate = GateReference & {
	inspectionModel: InspectionModel
	microdollars: number
	refused: boolean
	unfinished: ReleaseSuite[]
}

// Reject a stale ledger and exclude even a fully scored suite that had a refused reservation.
export function completedDecisionReads(
	saved: SavedGuidanceGate,
	inspectionModel: InspectionModel,
	microdollars: number,
): GateReference["results"] {
	if (!saved.refused || saved.inspectionModel !== inspectionModel || saved.microdollars !== microdollars) {
		throw Error("The refused guidance gate must match the discovery model and ledger balance")
	}
	const unfinished = new Set(saved.unfinished.map((row) => row.key))
	return Object.fromEntries(Object.entries(saved.results).filter(([key]) => !unfinished.has(key)))
}

async function verifyWorkerSample(
	sample: WorkerReference,
	worker: ReleaseSuite,
	inspectionModel: InspectionModel,
): Promise<void> {
	const verdicts: boolean[] = []
	for (const { key, attempt, report, passed } of sample.runs) {
		if (key !== worker.key || attempt !== verdicts.length + 1 || report?.usage.inspectionModel !== inspectionModel) {
			throw Error("Worker attempts must match the original fixture order and discovery model")
		}
		// Recheck the pinned revision, label digest, coverage and original five labels.
		await runSuite(worker, true, inspectionModel, report)
		const verdict = passesFixture(worker, report, { [key]: report })
		// Confirm the serving model separately from the discovery route.
		const guidance = report.decisionModels?.guidance
		if (verdict !== passed || !guidance?.length || !guidance.every((id) => canDecideFinding("performance", id))) {
			throw Error("Missing worker guidance evidence or changed worker verdict")
		}
		verdicts.push(verdict)
	}
	// Keep the two-of-three release rule.
	if (!passesReliabilityGate(verdicts)) {
		throw Error("Worker confirmation failed")
	}
}

// Price only the blocked and unrun suites. Use the most recent paired setup as a floor for the full read.
function priceRemaining(plan: ReleaseSuite[], saved: SavedGuidanceGate, completed: GateReference["results"]): void {
	let total = 0
	for (const row of plan) {
		if (completed[row.key]) {
			continue
		}
		// Include setup and target costs when this pair ran before.
		const prior = saved.results[row.key]
		const setup = saved.results[`incremental/${row.fixtureName}`]?.setupDollars ?? 0
		const actual = prior ? prior.receiptDollars + prior.setupDollars : setup
		// Round up at the quoted precision.
		row.estimate = Math.max(row.estimate, Math.ceil(actual * 100) / 100)
		console.log("Remaining", row.key, row.estimate.toFixed(2))
		total += row.estimate
	}
	console.log("Remaining total", total.toFixed(2))
}

async function continueDecisionGate(
	ledger: string,
	reference: string,
	inspectionModel: InspectionModel,
	planOnly: boolean,
): Promise<number> {
	const saved: SavedGuidanceGate = await Bun.file(`${ledger}.guidance-gate.json`).json()
	const sample: WorkerReference = await Bun.file(`${ledger}.guidance-workers.json`).json()
	const initial = evaluationSpend()
	const completed = completedDecisionReads(saved, inspectionModel, initial.microdollars)
	// Rebuild the full plan from the same price reference before accepting any previous score.
	const mean = readMeanReceiptDollars(ledger)
	const { plan, worker } = await quotePlan(await Bun.file(reference).json(), sample, inspectionModel, mean)
	await verifyWorkerSample(sample, worker, inspectionModel)
	// Compare both maps and the labels of every existing read, including the interrupted one.
	for (const [key, report] of Object.entries(saved.results)) {
		const row = plan.find((item) => item.key === key)
		if (!row) {
			throw Error(`Unexpected guidance result ${key}`)
		}
		await runSuite(row, true, inspectionModel, report)
	}
	// Stop on a real failure. A top-up authorizes only the remaining work.
	if (failedSuites(plan, completed, mean).some((row) => completed[row.key])) {
		throw Error("A completed guidance suite failed its original bar")
	}
	priceRemaining(plan, saved, completed)
	if (planOnly) {
		return 0
	}
	// Preserve both original files and reserve the continuation output before any paid request.
	const output = `${ledger}.guidance-gate-130.json`
	await writeFile(output, JSON.stringify({ initial, plan, results: completed, isBarMet: false }), { flag: "wx" })
	const release = await completeRelease(plan, output, completed, false, inspectionModel)
	return release === 0 && failedSuites(plan, completed, mean).length === 0 ? 0 : 1
}
