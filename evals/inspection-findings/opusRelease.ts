// Measure the same fixture suite on a new deployment. Prior receipts can supply prices only.
import { Database } from "bun:sqlite"
import { rename, writeFile } from "node:fs/promises"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { inspectionOpusFallbackAlias } from "@carlnotes/models/inspectionModelAliases"
import { configuredModelId, readLiteLLMModelPrices } from "@carlnotes/models/litellmProxy"
import { quoteReleaseSuites } from "./decisionRelease"
import { evalRound, evaluationSpend, withReleaseLedger } from "./inspectionEvalSpend"
import { passesReliabilityGate, reliabilitySuites } from "./inspectionReliability"
import { attemptSuite, saveReleaseProgress } from "./pythonRelease"
import { START_LIMIT_DOLLARS } from "./releaseLimit"
import { type ReleaseSuite, type ReleaseSuiteResult, readMeanReceiptDollars } from "./releasePlans"
import { failedSuites } from "./releaseScores"

type OpusSuiteAttempt = { suite: ReleaseSuite; round: number }
type OpusSuiteResult = { key: string; round: number; report?: ReleaseSuiteResult; passed: boolean }
const OPUS_INSPECTION_MODEL = "anthropicStandard"

// refuse stale local proxy configuration before starting the first paid turn
async function checkOpusRoutes(): Promise<void> {
	const aliases = ["standard", "standard-full", "security", "security-full", "security-incremental", "security-titles"]
	for (const alias of [
		...aliases.map((name) => `health-inspection-${name}`),
		...(["low", "high", "xhigh"] as const).map(inspectionOpusFallbackAlias),
	]) {
		// check the live price snapshot
		const prices = await readLiteLLMModelPrices(alias)
		const expectedModelId = alias.startsWith("inspection-opus-")
			? "anthropic/claude-opus-5-5"
			: "anthropic/claude-opus-5-6"
		// include cache reads and writes in the price check
		if (
			configuredModelId(prices) !== expectedModelId ||
			prices.inputCostPerToken !== 0.000004 ||
			prices.outputCostPerToken !== 0.00002 ||
			// compare cache prices at their per-token precision
			prices.cacheReadInputTokenCost !== 0.0000002 ||
			prices.cacheCreationInputTokenCost !== 0.000005
		) {
			throw Error(`Unexpected deployment or rate for ${alias}`)
		}
	}
}

// Reconcile older alias-only responses against the proxy's independently recorded deployment totals.
type ProxyDeploymentCount = { alias: string; model: string; seen: number; other: number; errors: number }
function matchesDeploymentCounts(ledger: Database, deployments: readonly ProxyDeploymentCount[]): boolean {
	const counts = ledger
		.query<{ alias: string; model: string; calls: number }, []>(`
		select json_extract(details,'$.alias') alias, json_extract(details,'$.modelId') model, count(*) calls
		from charges join model_attempts using(id) group by 1,2`)
		.all()
	// Require exact agreement on every deployment and attempt.
	return (
		counts.length === deployments.length &&
		counts.every(({ alias, model: modelId, calls: callCount }) =>
			deployments.some(
				(row) => row.alias === alias && row.model === modelId && row.seen === callCount && !row.other && !row.errors,
			),
		)
	)
}

// Verify all paid attempts independently of the fixture verdict.
export function hasVerifiedOpusReceipts(
	ledgerPath: string,
	deployments: readonly ProxyDeploymentCount[] = [],
): boolean {
	const receiptDatabase = new Database(ledgerPath, { readonly: true })
	try {
		// check all charged attempts and every unresolved reservation
		const totals = receiptDatabase
			.query<{ calls: number; invalid: number; aliasOnly: number; primaryCalls: number; fallbackCalls: number }, []>(`
		select count(*) calls,
		count(*) filter(where json_extract(details,'$.modelId')='claude-opus-5-6') primaryCalls,
		count(*) filter(where json_extract(details,'$.opusFallback') is not null) fallbackCalls,
		count(*) filter(where json_extract(details,'$.status')='succeeded' and
			coalesce(json_extract(details,'$.modelSource'),'') not in ('provider','proxyReceipt')) aliasOnly,
		count(*) filter(where pending=1 or details is null or json_extract(details,'$.modelId') is null
		or (json_extract(details,'$.modelId') like 'claude-opus-%' and
			json_extract(details,'$.modelId') != case when json_extract(details,'$.opusFallback') is null
				then 'claude-opus-5-6' else 'claude-opus-5-5' end)) invalid
		from charges left join model_attempts using(id)`)
			.get()
		// keep version totals in the gate log
		console.log("Deployment receipts", JSON.stringify(totals))
		if (!totals || totals.primaryCalls === 0 || totals.invalid > 0) {
			return false
		}
		// Accept an alias-only proxy response only with independent evidence of its deployment.
		return totals.aliasOnly === 0 || matchesDeploymentCounts(receiptDatabase, deployments)
	} finally {
		receiptDatabase.close()
	}
}

/** Price all 27 attempts, including the paired setups, before opening the fresh run. */
export async function runOpusRelease(isPlanOnly: boolean, inspectionModel: InspectionModel): Promise<number> {
	const ledgerPath = Bun.env.INSPECTION_EVAL_LEDGER
	const priceLedgerPath = Bun.env.INSPECTION_EVAL_PRICE_LEDGER
	const referencePath = Bun.env.INSPECTION_EVAL_REFERENCE
	// require the exact release allowance and discovery tier
	if (
		!ledgerPath ||
		!priceLedgerPath ||
		ledgerPath === priceLedgerPath ||
		!referencePath ||
		// check the version-specific budget and model
		Number(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS) !== START_LIMIT_DOLLARS ||
		inspectionModel !== OPUS_INSPECTION_MODEL
	) {
		throw Error("Set a fresh $100 ledger, prior price ledger, 21-suite reference and anthropicStandard")
	}
	// read the price reference without importing any result into the new sample
	const referenceGate = await Bun.file(referencePath).json()
	if (referenceGate.inspectionModel !== OPUS_INSPECTION_MODEL || !referenceGate.isBarMet) {
		throw Error("Expected a completed Opus reference")
	}
	// recheck the pinned revisions before pricing the repetitions
	const meanReceiptDollars = readMeanReceiptDollars(priceLedgerPath)
	const plan = await quoteReleaseSuites(referenceGate, OPUS_INSPECTION_MODEL, meanReceiptDollars, "guidance")
	const repeatedSuites = plan.filter((suite) => reliabilitySuites.includes(suite.key))
	// keep the three sample suites in each round
	if (repeatedSuites.length !== 3) {
		throw Error("Missing reliability suites")
	}
	const attemptQueue: OpusSuiteAttempt[] = [plan, repeatedSuites, repeatedSuites].flatMap((suites, index) =>
		suites.map((suite) => ({ suite, round: index + 1 })),
	)
	console.log(
		"Estimated",
		attemptQueue.length,
		"attempts",
		attemptQueue.reduce((totalDollars, attempt) => totalDollars + attempt.suite.estimate, 0).toFixed(2),
	)
	if (isPlanOnly) {
		return 0
	}
	// acquire the release lock before checking the starting balance
	return withReleaseLedger(ledgerPath, async () => {
		if (evaluationSpend().microdollars !== 0) {
			throw Error("Expected a fresh Opus ledger")
		}
		await checkOpusRoutes()
		return measureOpusRelease(ledgerPath, plan, attemptQueue, meanReceiptDollars)
	})
}

// Save each finished attempt before this worker starts another fixture.
async function measureOpusRelease(
	ledgerPath: string,
	plan: ReleaseSuite[],
	attemptQueue: OpusSuiteAttempt[],
	meanReceiptDollars: number,
): Promise<number> {
	const reportPath = `${ledgerPath}.opus.json`
	const samples: OpusSuiteResult[] = []
	const initial = evaluationSpend()
	const plannedAttemptCount = attemptQueue.length
	await writeFile(reportPath, JSON.stringify({ initial, plan, samples, isBarMet: false }), { flag: "wx" })
	// serialize checkpoints while unrelated local fixtures share one reservation queue
	let checkpointWrite = Promise.resolve()
	async function saveCheckpoint(isBarMet = false): Promise<void> {
		const releaseSnapshot = { initial, plan, samples, isBarMet, ...evaluationSpend() }
		await Bun.write(`${reportPath}.tmp`, JSON.stringify(releaseSnapshot, null, 2))
		await rename(`${reportPath}.tmp`, reportPath)
	}
	// use isolated fixture state and fresh predecessors for every round
	async function runQueuedSuites(): Promise<void> {
		while (attemptQueue.length && !evaluationSpend().refused) {
			const nextAttempt = attemptQueue.shift()
			if (!nextAttempt) {
				return
			}
			// bind the receipt recorder to one attempt
			const { suite, round } = nextAttempt
			const suiteResults: Record<string, ReleaseSuiteResult> = {}
			await evalRound.run({ suite: suite.key, round }, () =>
				attemptSuite(suite, false, OPUS_INSPECTION_MODEL, suiteResults, []),
			)
			// retain every miss and every incomplete read
			const suiteReport = suiteResults[suite.key]
			const hasAttemptPassed = !!suiteReport && !failedSuites([suite], suiteResults, meanReceiptDollars).length
			samples.push({ key: suite.key, round, report: suiteReport, passed: hasAttemptPassed })
			// publish progress after each result
			console.log(
				"Recorded",
				suite.key,
				round,
				hasAttemptPassed,
				suiteReport?.passedUnitCount,
				suiteReport?.unitCount,
				evaluationSpend().microdollars,
			)
			// wait for concurrent writers before replacing the checkpoint
			checkpointWrite = checkpointWrite.then(() => saveCheckpoint())
			await checkpointWrite
		}
	}
	await Promise.all(Array.from({ length: 4 }, () => runQueuedSuites()))
	// check the original aggregate bars using the first complete passing sample for each repeated fixture
	const suiteResults: Record<string, ReleaseSuiteResult> = {}
	const failedSuiteKeys: string[] = []
	for (const suite of plan) {
		const suiteAttempts = samples.filter((attempt) => attempt.key === suite.key).sort((a, b) => a.round - b.round)
		// apply the two-of-three rule only to the prespecified sample
		const hasSuitePassed = reliabilitySuites.includes(suite.key)
			? passesReliabilityGate(suiteAttempts.map((attempt) => attempt.passed))
			: suiteAttempts.length === 1 && suiteAttempts[0]?.passed
		// require complete attempts and select one intact report for aggregate grading
		if (!hasSuitePassed || suiteAttempts.some((attempt) => attempt.report?.otherModelCallCount !== 0)) {
			failedSuiteKeys.push(suite.key)
		}
		const suiteReport = suiteAttempts.find((attempt) => attempt.passed)?.report ?? suiteAttempts[0]?.report
		if (suiteReport) {
			suiteResults[suite.key] = suiteReport
		}
	}
	// Verify every attempt, including the third run of a passing reliability suite.
	const hasVerifiedRoutes = hasVerifiedOpusReceipts(ledgerPath)
	// grade complete suites together with their original group bars
	const releaseProgress = await saveReleaseProgress(
		`${ledgerPath}.opus-grade.json`,
		suiteResults,
		plan,
		failedSuiteKeys,
		evaluationSpend(),
		OPUS_INSPECTION_MODEL,
	)
	// block release on an incomplete sample
	const hasReleasePassed =
		hasVerifiedRoutes &&
		releaseProgress.isBarMet &&
		samples.length === plannedAttemptCount &&
		!failedSuites(plan, suiteResults, meanReceiptDollars).length
	// Persist the verdict only after checking every planned attempt.
	await saveCheckpoint(hasReleasePassed)
	console.log("Opus release", hasReleasePassed, failedSuiteKeys)
	return hasReleasePassed ? 0 : 1
}
