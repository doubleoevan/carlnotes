// Spend only on new fixtures or suites whose recorded model requests differ.
import { rename } from "node:fs/promises"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import { checkComponentCandidates } from "./componentCandidates"
import { evalRound, evaluationSpend, readEvalSpendRecord } from "./inspectionEvalSpend"
import { BASELINE_PERFORMANCE_FIXTURE_NAMES } from "./inspectionFixtures"
import { runSuite } from "./inspectionReleaseSuite"
import { printExpectedStop, START_LIMIT_DOLLARS, stopsBeforeSuite } from "./releaseLimit"
import {
	COMPONENT_SUITES,
	PRICE_REFERENCE_NAMES,
	pairedFixtureNames,
	priceReleasePlan,
	RECENT_CHARGE_COUNT,
	RELEASE_PLAN_NAMES,
	type ReleaseSuite,
	type ReleaseSuiteResult,
	toSuiteKey,
} from "./releasePlans"
import { passesFixture, passesTechStackChecks } from "./releaseScores"
import { attemptsPerSuite, passesReliabilityGate, reliabilitySuites } from "./reliabilityRules"

type SuiteRecording = { count: number; digest: string }
type SuiteAttempt = ReleaseSuite & { round: number }
type ReleaseCheckpoint = { revision: string; results: Record<string, ReleaseSuiteResult>; inProgress?: string }
const componentSuiteKeys = COMPONENT_SUITES.map(([name, mode]) => toSuiteKey(name, mode))

// Compare multisets including every duplicate. Concurrency can change request order.
export function indexRequests(rows: string): Map<string, SuiteRecording> {
	const requestsBySuite = new Map<string, string[]>()
	for (const requestRow of rows.trim().split("\n")) {
		// Validate the recorder's fields before grouping requests by suite.
		const requestFields: unknown = JSON.parse(requestRow)
		if (
			!Array.isArray(requestFields) ||
			requestFields.length < 6 ||
			!requestFields.every((field) => typeof field === "string" && field)
		) {
			throw new Error("Invalid recorded request")
		}
		// Keep duplicate requests under the same suite.
		const suiteKey = String(requestFields[0])
		const suiteRequests = requestsBySuite.get(suiteKey) ?? []
		suiteRequests.push(JSON.stringify(requestFields))
		requestsBySuite.set(suiteKey, suiteRequests)
	}
	return new Map(
		[...requestsBySuite].map(([suiteKey, suiteRequests]) => [
			suiteKey,
			{ count: suiteRequests.length, digest: digest(suiteRequests.sort()) },
		]),
	)
}

function digest(value: unknown): string {
	return new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex")
}

function requestStatus(before: SuiteRecording | undefined, after: SuiteRecording): string {
	if (!before) {
		return "new"
	}
	return before.digest === after.digest ? "unchanged" : "changed"
}

export function compareRequests(
	suites: ReleaseSuite[],
	before: Map<string, SuiteRecording>,
	after: Map<string, SuiteRecording>,
): {
	attempts: SuiteAttempt[]
	proof: { key: string; before?: SuiteRecording; after: SuiteRecording; status: string }[]
} {
	const attempts: SuiteAttempt[] = []
	const proof = suites.map((suite) => {
		const previousRequests = before.get(suite.key)
		const currentRequests = after.get(suite.key)
		// Reject missing evidence before pricing an attempt.
		if (!currentRequests || (!previousRequests && !componentSuiteKeys.includes(suite.key))) {
			throw new Error(`Missing recorded requests for ${suite.key}`)
		}
		const status = requestStatus(previousRequests, currentRequests)
		if (status !== "unchanged") {
			// Preserve all three attempts for the existing reliability suites.
			const attemptCount = reliabilitySuites.includes(suite.key) ? attemptsPerSuite : 1
			for (let round = 1; round <= attemptCount; round++) {
				attempts.push({ ...suite, round })
			}
		}
		return { key: suite.key, before: previousRequests, after: currentRequests, status }
	})
	// Check both recordings for unknown suites.
	const plannedSuiteKeys = new Set(suites.map((suite) => suite.key))
	for (const suiteKey of [...before.keys(), ...after.keys()]) {
		if (!plannedSuiteKeys.has(suiteKey)) {
			throw new Error(`Unplanned suite ${suiteKey}`)
		}
	}
	// Keep both new apps ahead of affected JavaScript suites, then preserve existing plan order.
	const suitePriority = (suite: ReleaseSuite): number =>
		componentSuiteKeys.includes(suite.key) ? 0 : pairedFixtureNames.slice(1).includes(suite.fixtureName) ? 1 : 2
	attempts.sort((firstSuite, secondSuite) => suitePriority(firstSuite) - suitePriority(secondSuite))
	return { attempts, proof }
}

function attemptKey(attempt: SuiteAttempt): string {
	return `${attempt.key}#${attempt.round}`
}

// Check the combined bar only when the same-mode reports establish its denominator.
function passesComponentPlanAttempt(
	attempt: SuiteAttempt,
	suiteReport: ReleaseSuiteResult,
	reportsBySuite: Record<string, ReleaseSuiteResult>,
): boolean {
	if ("isBarMet" in suiteReport) {
		return passesTechStackChecks(suiteReport)
	}
	// Keep the zero-extra bar for both component apps.
	if (componentSuiteKeys.includes(attempt.key) && suiteReport.unlabelledFindings.length > 0) {
		return false
	}
	// A request digest cannot tell us how many extras an unchanged peer reported.
	if (
		suiteReport.unlabelledFindings.length &&
		BASELINE_PERFORMANCE_FIXTURE_NAMES.some((fixture) => fixture === attempt.fixtureName)
	) {
		// Require all three counts before using the combined allowance.
		for (const fixture of BASELINE_PERFORMANCE_FIXTURE_NAMES) {
			const peerReport = reportsBySuite[toSuiteKey(fixture, attempt.mode)]
			if (!peerReport || !("kind" in peerReport) || peerReport.kind !== suiteReport.kind) {
				return false
			}
		}
	}
	// Apply the original scoring rules to the complete group.
	return passesFixture(attempt, suiteReport, reportsBySuite)
}

/**
 * Scores completed reports without running a model or changing any older suite's allowance.
 */
export function checkVerdicts(attempts: SuiteAttempt[], results: ReleaseCheckpoint["results"]): boolean {
	const verdictsBySuite = new Map<string, boolean[]>()
	const reportsBySuite: Record<string, ReleaseSuiteResult> = {}
	for (const attempt of attempts) {
		const suiteReport = results[attemptKey(attempt)]
		// Use only complete reports to establish a peer's count of extras.
		if (suiteReport?.passEnding === "finished") {
			reportsBySuite[attempt.key] = suiteReport
		}
	}
	for (const attempt of attempts) {
		const suiteReport = results[attemptKey(attempt)]
		// Require an independent result for every attempt.
		if (!suiteReport) {
			return false
		}
		// Fail a partial round without erasing the other two verdicts.
		const hasAttemptPassed =
			suiteReport.passEnding === "finished" && passesComponentPlanAttempt(attempt, suiteReport, reportsBySuite)
		const roundVerdicts = verdictsBySuite.get(attempt.key) ?? []
		// Keep each verdict in its own round.
		roundVerdicts.push(hasAttemptPassed)
		verdictsBySuite.set(attempt.key, roundVerdicts)
	}
	return [...verdictsBySuite].every(([suiteKey, roundVerdicts]) =>
		reliabilitySuites.includes(suiteKey)
			? passesReliabilityGate(roundVerdicts)
			: roundVerdicts.length === 1 && roundVerdicts[0],
	)
}

async function readRecording(recordingPath: string | undefined): Promise<Map<string, SuiteRecording>> {
	if (!recordingPath) {
		throw new Error("Set both INSPECTION_EVAL_REQUESTS_BEFORE and INSPECTION_EVAL_REQUESTS_AFTER")
	}
	return indexRequests(await Bun.file(recordingPath).text())
}

async function priceSuitesByKey(priceHistoryPath: string): Promise<Map<string, ReleaseSuite>> {
	const suites = new Map<string, ReleaseSuite>()
	for (const name of [
		"component-release" as const,
		...RELEASE_PLAN_NAMES.filter((name) => name !== "component-release"),
	]) {
		for (const suite of await priceReleasePlan(name, priceHistoryPath)) {
			suites.set(suite.key, suite)
		}
	}
	return suites
}

function recordingCheckpoint(spendRecordPath: string, before: Map<string, SuiteRecording>): string {
	const checkpointPrefix = `${spendRecordPath}.components`
	if (!componentSuiteKeys.every((key) => before.has(key))) {
		return `${checkpointPrefix}.json`
	}
	return `${checkpointPrefix}.${digest([...before].sort(([a], [b]) => a.localeCompare(b)))}.json`
}

export async function readComponentProgress(
	checkpointPath: string,
	revision: string,
	planOnly: boolean,
): Promise<ReleaseCheckpoint> {
	const checkpointFile = Bun.file(checkpointPath)
	const checkpoint: ReleaseCheckpoint = (await checkpointFile.exists())
		? await checkpointFile.json()
		: { revision, results: {} }
	if (checkpoint.revision !== revision || checkpoint.inProgress) {
		// A dry comparison may inspect new inputs without replacing any paid progress.
		if (planOnly) {
			return { revision, results: {} }
		}
		throw new Error("Incompatible or interrupted component checkpoint")
	}
	return checkpoint
}

export async function runComponentRelease(
	spendRecordPath: string,
	priceHistoryPath: string,
	inspectionModel: InspectionModel,
	planOnly: boolean,
): Promise<number> {
	// Keep the same limit for the rehearsal, all calls and every resumed suite.
	const limitDollars = Number(Bun.env.INSPECTION_EVAL_LIMIT_DOLLARS)
	if (limitDollars !== START_LIMIT_DOLLARS) {
		throw new Error("Component evaluations require the original $100 limit")
	}
	const spendLimit = { spendRecordPath, limitDollars }
	// Compare every recorded suite before deciding which calls to pay for.
	const pricedSuites = await priceSuitesByKey(priceHistoryPath)
	const previousRequests = await readRecording(Bun.env.INSPECTION_EVAL_REQUESTS_BEFORE)
	const currentRequests = await readRecording(Bun.env.INSPECTION_EVAL_REQUESTS_AFTER)
	const { attempts, proof } = compareRequests([...pricedSuites.values()], previousRequests, currentRequests)

	// Refuse changes to the pricing, model, fixtures or recorded inputs on resume.
	const revision = digest({ inspectionModel, proof, attempts })
	// Keep each earlier recording's results alongside the same ledger when a correction changes the requests.
	const checkpointPath = recordingCheckpoint(spendRecordPath, previousRequests)
	const checkpoint = await readComponentProgress(checkpointPath, revision, planOnly)
	// Write the results atomically beside the spend record.
	const saveCheckpoint = async (): Promise<void> => {
		const spend = evaluationSpend()
		await Bun.write(`${checkpointPath}.tmp`, JSON.stringify({ ...checkpoint, proof, attempts, spend }, null, 2))
		await rename(`${checkpointPath}.tmp`, checkpointPath)
	}
	await checkComponentCandidates()
	// Validate the pinned fixture and predecessor before spending.
	for (const attempt of attempts) {
		await runSuite(attempt, true, inspectionModel, checkpoint.results[attemptKey(attempt)])
	}
	const pendingAttempts = attempts.filter((attempt) => !checkpoint.results[attemptKey(attempt)])
	console.log("Price reference", priceHistoryPath, "Spend and holds", readEvalSpendRecord(spendRecordPath))
	console.log("Latest settled charges used for mean", RECENT_CHARGE_COUNT)
	console.table(
		pendingAttempts.map(({ key, round, estimate, fixtureName }) => ({
			key,
			round,
			estimate,
			fixtureName,
			fallbackReference: PRICE_REFERENCE_NAMES[key] ?? fixtureName,
		})),
	)
	// Print the outstanding estimate including all rounds.
	console.log("Estimated total", pendingAttempts.reduce((total, suite) => total + suite.estimate, 0).toFixed(2))
	printExpectedStop(pendingAttempts, spendLimit)
	if (planOnly) {
		await Bun.write(`${checkpointPath}.${revision}.plan`, JSON.stringify({ proof, attempts, revision }, null, 2))
		return 0
	}

	// Mark an attempt before dispatch so an interrupted or refused run cannot silently spend twice.
	for (const [index, attempt] of pendingAttempts.entries()) {
		if (evaluationSpend().refused || stopsBeforeSuite(pendingAttempts.slice(index), spendLimit)) {
			return 1
		}
		const roundKey = attemptKey(attempt)
		// Save the active round before sending any requests.
		checkpoint.inProgress = roundKey
		await saveCheckpoint()
		const suiteReport = await evalRound.run({ suite: attempt.key, round: attempt.round }, () =>
			runSuite(attempt, false, inspectionModel),
		)
		if (!suiteReport || evaluationSpend().refused) {
			if (suiteReport) {
				// Preserve the incomplete report and refusal together.
				checkpoint.results[roundKey] = suiteReport
			}
			await saveCheckpoint()
			return 1
		}
		// Save each completed round before starting another.
		checkpoint.results[roundKey] = suiteReport
		delete checkpoint.inProgress
		await saveCheckpoint()
		console.log(roundKey, suiteReport.passEnding, evaluationSpend())
	}
	return checkVerdicts(attempts, checkpoint.results) ? 0 : 1
}
