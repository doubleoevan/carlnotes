// Run the Python release fixtures in priority order. Keep reference results out of the write path.
import { Database } from "bun:sqlite"
import { copyFile, rename } from "node:fs/promises"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { defaultInspectionModel } from "@carlnotes/server/inspectionSettings"
import type { FixtureReport } from "./evaluateInspectionFixture"
import {
	MAX_UNLABELLED_COUNT,
	passesFixtureChecks,
	passesInspectionGate,
	requiredControlFindingCount,
	scoreInspectionKinds,
} from "./inspectionEvalPolicy"
import { evaluationSpend, withReleaseLedger } from "./inspectionEvalSpend"
import { GO_FIXTURE_NAMES, loadNamedFixture, PERFORMANCE_CONTROL_FIXTURE_NAMES } from "./inspectionFixtures"
import { runSuite } from "./inspectionReleaseSuite"
import { checkInventoryCandidates } from "./pythonCandidates"
import type { runTechStackEval } from "./techStackEval"

type InspectionReadMode = "incremental" | "full"
type TechStackReport = Awaited<ReturnType<typeof runTechStackEval>>["report"]
export type ReleaseSuiteResult = FixtureReport | TechStackReport
type FixtureCostReference = { fixtureName: string; receiptCount?: number; receiptDollars: number; setupDollars: number }
export type ReleaseSuite = { fixtureName: string; mode: InspectionReadMode; estimate: number; key: string }
const pairedFixtureNames = [
	"inventory-service",
	"orders-api",
	"shop-monorepo",
	...PERFORMANCE_CONTROL_FIXTURE_NAMES,
	"quality-store",
	"security-portal",
	"tech-stack",
]

/** Blend recorded per-fixture receipt totals with a conservative per-attempt ledger floor. */
export function priceSuites(
	full: FixtureCostReference[],
	incremental: FixtureCostReference[],
	meanPrice: number,
): ReleaseSuite[] {
	function suite(fixtureName: string, mode: InspectionReadMode): ReleaseSuite {
		// Use the existing package fixture until Python has its own receipts.
		const name = fixtureName === "tech-stack-python" ? "tech-stack" : fixtureName
		const reference = (mode === "full" ? full : incremental).find((row) => row.fixtureName === name)
		if (!reference || !(meanPrice > 0)) {
			throw new Error(`Missing fixture prices for ${name}`)
		}
		return { fixtureName, mode, key: `${mode}/${fixtureName}`, estimate: estimateCost(reference, meanPrice) }
	}
	// Give Python the first three reads and reserve the original release bars for their original fixtures.
	return [
		suite("inventory-service", "full"),
		suite("tech-stack-python", "full"),
		...pairedFixtureNames.map((name) => suite(name, "incremental")),
		...[...pairedFixtureNames.slice(1), ...GO_FIXTURE_NAMES, "tech-stack-go"].map((name) => suite(name, "full")),
	]
}

export function estimateCost(reference: FixtureCostReference, meanPrice: number): number {
	// Include the predecessor and use the larger of observed spend and mean receipt price.
	const estimate =
		Math.max((reference.receiptCount ?? 2) * meanPrice, reference.receiptDollars) + reference.setupDollars
	if (!Number.isFinite(estimate) || estimate <= 0) {
		throw new Error("Missing fixture cost")
	}
	return Math.ceil(estimate * 100) / 100
}

export function readMeanReceiptDollars(path: string): number {
	const history = new Database(path, { readonly: true })
	try {
		const row = history
			.query<{ price: number }, []>("SELECT avg(amount) AS price FROM charges WHERE pending=0 AND amount>0")
			.get()
		// Require at least one positive settled charge.
		if (!row?.price) {
			throw new Error("Missing settled ledger prices")
		}
		return row.price / 1_000_000
	} finally {
		history.close()
	}
}

function passesTechStackChecks(result: TechStackReport): boolean {
	return (
		result.passEnding === "finished" &&
		result.isBarMet &&
		result.otherModelCallCount === 0 &&
		// Require a priced ranking and a complete delivery.
		!result.unknownReceipts &&
		result.rankingDollars > 0 &&
		result.passedUnitCount === result.unitCount &&
		Math.abs(result.receiptDollars - result.costDollars) < 0.000001
	)
}

// Select all contributors to a failed group without changing the separate gate calculation.
export function failedSuites(
	plan: ReleaseSuite[],
	results: Record<string, ReleaseSuiteResult>,
	meanPrice: number,
): ReleaseSuite[] {
	return plan.flatMap((row) => {
		const report = results[row.key]
		if (!report) {
			return [row]
		}
		// Price both phases again from the same ledger before replacing a failed attempt.
		const retry = [{ ...row, estimate: estimateCost(report, meanPrice) }]
		if ("isBarMet" in report) {
			return passesTechStackChecks(report) ? [] : retry
		}
		return passesFixture(row, report, results) ? [] : retry
	})
}

export function passesFixture(
	row: ReleaseSuite,
	report: FixtureReport,
	results: Record<string, ReleaseSuiteResult>,
): boolean {
	// Keep the exact label and clean control checks for every read.
	const control = PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(row.fixtureName)
	// Require a complete read and every labelled unit.
	if (
		!passesFixtureChecks(report, control ? 0 : MAX_UNLABELLED_COUNT) ||
		report.passedUnitCount !== report.unitCount ||
		report.changedPathRead === false ||
		report.leftOutFindings.length
	) {
		return false
	}
	// Count extras across the same ten-issue suite, leaving independent languages separate.
	if (control || !pairedFixtureNames.includes(row.fixtureName) || !report.unlabelledFindings.length) {
		return true
	}
	// Combine only the other fixtures in this kind and read mode.
	const peers = pairedFixtureNames.filter((name) => !PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(name))
	const extras = peers.reduce((sum, name) => {
		const peer = results[`${row.mode}/${name}`]
		return sum + (peer && "kind" in peer && peer.kind === report.kind ? peer.unlabelledFindings.length : 0)
	}, 0)
	return extras <= MAX_UNLABELLED_COUNT
}

type ReadModeScore = Omit<Parameters<typeof passesInspectionGate>[0], "checks"> & { isBarMet: boolean }
type ReleaseGateProgress = ReturnType<typeof evaluationSpend> & {
	isBarMet: boolean
	unfinished: ReleaseSuite[]
	full: ReadModeScore
	incremental: ReadModeScore
	independent: { name: string; passed: boolean }[]
}
function scoreReadMode(results: Record<string, ReleaseSuiteResult>, mode: InspectionReadMode): ReadModeScore {
	const reports = pairedFixtureNames.map((name) => results[`${mode}/${name}`])
	const fixtures = reports.filter((report): report is FixtureReport => !!report && "foundSymbols" in report)
	const tech = reports.at(-1)
	// Keep the original release denominators.
	const found = fixtures.flatMap((row) => row.foundSymbols).length
	const passed = reports.reduce((total, row) => total + (row?.passedUnitCount ?? 0), 0)
	const units = reports.reduce((total, row) => total + (row?.unitCount ?? 0), 0)
	const complete =
		tech?.passEnding === "finished" &&
		fixtures.length === pairedFixtureNames.length - 1 &&
		fixtures.every(
			(row) => row.passEnding === "finished" && !row.unfinishedSubjects.length && row.changedPathRead !== false,
		)
	// Keep controls independent of the ten-issue suites.
	const checks = fixtures.every(
		(row) =>
			!row.flaggedCleanSymbols.length &&
			!row.leftOutFindings.length &&
			!row.secretMarkerLeakCount &&
			(!PERFORMANCE_CONTROL_FIXTURE_NAMES.includes(row.fixtureName) ||
				(!row.unlabelledFindings.length && row.foundSymbols.length === requiredControlFindingCount(row.fixtureName))),
	)
	const kinds = scoreInspectionKinds(fixtures).every((suite) => suite.passed)
	const unsettled = reports.reduce((sum, row) => sum + (row?.unknownReceipts ?? 0), 0)
	const offRoute = reports.reduce((sum, row) => sum + (row?.otherModelCallCount ?? 0), 0)
	const isBarMet = passesInspectionGate({
		found,
		passed,
		units,
		complete,
		unsettled,
		offRoute,
		checks: !!tech && "isBarMet" in tech && passesTechStackChecks(tech) && checks && kinds,
	})
	return { found, passed, units, complete, unsettled, offRoute, isBarMet }
}

/** Save an atomic checkpoint after each fixture, even if the next authorization fails. */
export async function saveReleaseProgress(
	path: string,
	results: Record<string, ReleaseSuiteResult>,
	plan: ReleaseSuite[],
	blocked: string[],
	spend = evaluationSpend(),
	inspectionModel = defaultInspectionModel(),
): Promise<ReleaseGateProgress> {
	const { refused } = spend
	const unfinished = plan.filter(
		(row) => !results[row.key] || results[row.key]?.passEnding !== "finished" || blocked.includes(row.key),
	)
	const full = scoreReadMode(results, "full")
	const incremental = scoreReadMode(results, "incremental")
	// Keep the language fixtures outside the 97-unit denominator.
	const independent = [...GO_FIXTURE_NAMES, "tech-stack-go", "tech-stack-python"].map((name) => {
		const key = `full/${name}`
		const report = results[key]
		const suite = plan.find((row) => row.key === key)
		const passed =
			// Check independent language suites on their own bars.
			!!report &&
			("isBarMet" in report ? passesTechStackChecks(report) : !!suite && passesFixture(suite, report, results))
		return { name, passed }
	})
	// Never infer success from the completed portion of a capped gate.
	const isBarMet =
		!refused && !unfinished.length && full.isBarMet && incremental.isBarMet && independent.every((row) => row.passed)
	const summary = { isBarMet, ...spend, unfinished, full, incremental, independent }
	await Bun.write(`${path}.tmp`, JSON.stringify({ ...summary, inspectionModel, plan, results }, null, 2))
	await rename(`${path}.tmp`, path)
	return summary
}

export async function runPythonRelease(
	planOnly: boolean,
	inspectionModel?: InspectionModel,
	rerunFailed = false,
): Promise<number> {
	const path = Bun.env.INSPECTION_EVAL_LEDGER
	const history = Bun.env.INSPECTION_EVAL_PRICE_LEDGER
	if (!history || !path || path === history || Number(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS) !== 60) {
		throw new Error("Set one $60 ledger and a separate read-only price history")
	}
	// Own the checkpoint before looking for previous results.
	const run = (): Promise<number> =>
		runReleaseSuites(path, history, planOnly, inspectionModel ?? defaultInspectionModel(), rerunFailed)
	return planOnly ? run() : withReleaseLedger(path, run)
}

async function runReleaseSuites(
	path: string,
	history: string,
	planOnly: boolean,
	inspectionModel: InspectionModel,
	rerunFailed: boolean,
): Promise<number> {
	// Price every fixture before allowing any model call.
	const full = await Bun.file(new URL("../results/inspection-findings.json", import.meta.url)).json()
	const incremental = await Bun.file(
		new URL("../results/scoped-reads/inspection-findings-anthropic-premium-incremental.json", import.meta.url),
	).json()
	// Quote every fixture before the first model request.
	const plan = priceSuites(full.fixtureReports, incremental.fixtureReports, readMeanReceiptDollars(history))
	// Resume only this ledger’s checkpoint.
	const progressPath = `${path}.json`
	const results = await resumeResults(progressPath, planOnly, rerunFailed, plan, inspectionModel)
	// Quote only the requested reruns and keep all original denominators.
	const pending = rerunFailed
		? failedSuites(plan, results, readMeanReceiptDollars(path))
		: plan.filter((row) => results[row.key]?.passEnding !== "finished")
	console.table(pending)
	console.log("Estimated total", pending.reduce((total, row) => total + row.estimate, 0).toFixed(2))
	await checkInventoryCandidates(await loadNamedFixture("inventory-service"))
	if (rerunFailed && pending.length) {
		// Preserve the previous attempt and invalidate every selected result before dispatch.
		if (!planOnly) {
			await copyFile(progressPath, `${progressPath}.before-${Date.now()}`)
		}
		// Update the estimates for unrun work even if a later authorization fails.
		for (const row of pending) {
			delete results[row.key]
		}
		applyEstimates(plan, pending)
		// Keep a durable list of requested reruns across an interruption.
		if (!planOnly) {
			await saveReleaseProgress(progressPath, results, plan, [], evaluationSpend(), inspectionModel)
		}
	}
	return completeRelease(plan, progressPath, results, planOnly, inspectionModel)
}

export async function resumeResults(
	progressPath: string,
	planOnly: boolean,
	rerunFailed: boolean,
	plan: ReleaseSuite[],
	inspectionModel: InspectionModel,
): Promise<Record<string, ReleaseSuiteResult>> {
	const previous = Bun.file(progressPath)
	const checkpoint = (await previous.exists()) ? await previous.json() : undefined
	if (!planOnly && checkpoint?.refused) {
		throw new Error("The fixture ledger has already refused a charge")
	}
	// Require a checkpoint to select failed fixtures.
	if (rerunFailed && !checkpoint?.results) {
		throw new Error("Reruns require a previous fixture checkpoint")
	}
	if (planOnly && !rerunFailed) {
		return {}
	}
	// Reject unlabelled and mixed-model results before dispatching another fixture.
	if (Object.keys(checkpoint?.results ?? {}).length && checkpoint.inspectionModel !== inspectionModel) {
		throw new Error("The saved fixture results require the original inspection model")
	}
	await verifySavedSuites(plan, checkpoint?.results ?? {}, inspectionModel)
	// Preserve prior quotes for retained suites when a second rerun replaces only one result.
	const previousPlan: ReleaseSuite[] = checkpoint?.plan ?? []
	applyEstimates(plan, previousPlan)
	return checkpoint?.results ?? {}
}

async function verifySavedSuites(
	plan: ReleaseSuite[],
	results: Record<string, ReleaseSuiteResult>,
	inspectionModel: InspectionModel,
): Promise<void> {
	// Use the dry reader to compare the fixture and both maps without model calls.
	for (const [key, saved] of Object.entries(results)) {
		const suite = plan.find((row) => row.key === key)
		if (!suite || !saved) {
			throw new Error(`Unknown saved release suite ${key}`)
		}
		await runSuite(suite, true, inspectionModel, saved)
	}
}

function applyEstimates(plan: ReleaseSuite[], quotes: ReleaseSuite[]): void {
	const estimates = new Map(quotes.map((row) => [row.key, row.estimate]))
	for (const row of plan) {
		row.estimate = estimates.get(row.key) ?? row.estimate
	}
}

export async function attemptSuite(
	row: ReleaseSuite,
	planOnly: boolean,
	inspectionModel: InspectionModel | undefined,
	results: Record<string, ReleaseSuiteResult>,
	blocked: string[],
): Promise<void> {
	console.log(planOnly ? "Planned" : "Starting", row.key, row.estimate)
	try {
		const report = await runSuite(row, planOnly, inspectionModel)
		if (report) {
			results[row.key] = report
			// Keep each refusal beside the scored attempt, including the paired predecessor.
			console.log(
				"Decisions",
				row.key,
				JSON.stringify({ prior: report.predecessorDecisions ?? [], current: report.decisions ?? [] }),
			)
		}
	} catch (error) {
		// Keep failures separate from paid evidence.
		blocked.push(row.key)
		console.error("Incomplete fixture", row.key, error instanceof Error ? error.name : "Unknown")
	}
}
export async function completeRelease(
	plan: ReleaseSuite[],
	progressPath: string,
	results: Record<string, ReleaseSuiteResult>,
	planOnly: boolean,
	inspectionModel?: InspectionModel,
): Promise<number> {
	const blocked: string[] = []
	// Stop immediately on a refused reservation.
	for (const row of plan) {
		const { key } = row
		if (evaluationSpend().refused) {
			break
		}
		// Skip completed fixtures on a restart.
		if (results[key]?.passEnding === "finished") {
			continue
		}
		await attemptSuite(row, planOnly, inspectionModel, results, blocked)
		// Checkpoint the current result even if the model returned a partial answer.
		if (evaluationSpend().refused) {
			blocked.push(key)
		}
		if (!planOnly) {
			const summary = await saveReleaseProgress(
				progressPath,
				results,
				plan,
				blocked,
				evaluationSpend(),
				inspectionModel,
			)
			console.log("Recorded", key, summary.microdollars)
		}
	}
	// Require both complete modes and all independent language checks.
	if (planOnly) {
		return blocked.length ? 1 : 0
	}
	const summary = await saveReleaseProgress(progressPath, results, plan, blocked, evaluationSpend(), inspectionModel)
	console.log(JSON.stringify(summary))
	return summary.isBarMet ? 0 : 1
}
