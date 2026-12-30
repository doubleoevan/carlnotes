import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { INSPECTION_TASK_QUEUE, INSPECTION_WRITE_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { findingDecisionModel, isFindingDecision } from "@carlnotes/models/inspectionDecisionModel"
import {
	inspectionFetch,
	withInspectionCalls,
	withInspectionResult,
	withInspectionStep,
} from "@carlnotes/models/inspectionModelCalls"
import type { StoredCheckpointOptions } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import {
	readInspectionCommitPages,
	saveInspectionCommitPages,
} from "@carlnotes/pipeline/inspections/inspectionCommitPages"
import {
	commitInspectionProgress,
	readInspectionProgress,
	toInspectionPassResult,
} from "@carlnotes/pipeline/inspections/inspectionProgress"
import { toInspectionCheckpointFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { loadPinnedInspection } from "@carlnotes/pipeline/inspections/pinnedInspection"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { inspectionFaultRates } from "@carlnotes/server/inspectionSettings"
import {
	compareInspectionFindingsActivity,
	type InspectionActivityInput,
	publishInspectionFallbackActivity,
	sendInspectionEmailActivity,
	succeedInspectionActivity,
} from "./runInspectionActivities"
import type { WorkflowTestWorker } from "./workflowTestFixtures"

// Interrupt individual activities in an isolated worker process.
export type InspectionCrashPoint = "finding" | "recheck" | "comparison" | "publication"
export type InspectionChaosScenario = {
	kind: InspectionKind
	options: StoredCheckpointOptions
	rate: number
	seed: number
}
export type InspectionChaosScope = {
	scenario: InspectionChaosScenario
	random: () => number
	metrics: Record<string, number>
	accepted: string[]
}
export const FINDING_TURN_COUNT = 4

// repeat the exact sequence of draws for a given scenario independently of worker scheduling.
function createSeededRandom(seed: number): () => number {
	let randomState = Math.imul(seed, 0x9e3779b1) >>> 0
	return () => {
		randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0
		return randomState / 4294967296
	}
}

export function toInspectionChaosScope(scenario: InspectionChaosScenario): InspectionChaosScope {
	return {
		scenario,
		random: createSeededRandom(scenario.seed + 1000 * inspectionKinds.indexOf(scenario.kind)),
		metrics: {},
		accepted: [],
	}
}

// keep the crash child blocked until the parent kills its process without draining activities.
export function interruptInspectionWorker(): Promise<never> {
	if (!process.send) {
		throw new Error("Crash fixture needs its parent")
	}
	process.send("interrupt")
	return new Promise(() => {})
}

async function storeFixtureSnapshot(scope: InspectionChaosScope): Promise<void> {
	// keep the archive fake and exercise real encrypted result pages.
	const pin = await loadPinnedInspection(scope.scenario.options.charge.inspectionId)
	const entries = Array.from({ length: FINDING_TURN_COUNT }, (_, index) => ({
		path: `src/work${index + 1}.ts`,
		size: 4,
	}))
	const snapshotFiles = new Map(entries.map(({ path }) => [path, "code"]))
	await retryOperation({ boundary: "storage", operation: "download", run: async () => snapshotFiles })
	await saveInspectionCommitPages(pin, { snapshotFiles, treeEntries: entries })
}

/**
 * Price the offline receipt on the same deployment that may judge this kind of finding.
 */
export function toFixtureModelId(): string {
	const callContext = inspectionCallContext.getStore()
	if (callContext?.inspectionKind && isFindingDecision(callContext.role)) {
		return findingDecisionModel(callContext.inspectionKind) === "anthropicPremium"
			? "claude-fable-5-2"
			: "claude-opus-5-6"
	}
	// Use the discovery deployment for other roles.
	return "claude-opus-5-6"
}

// exercise real pre-dispatch holds and token receipts with an offline provider.
async function simulateProviderCall(): Promise<void> {
	const send = inspectionFetch(
		"fixture",
		"high",
		async () =>
			Response.json({
				id: crypto.randomUUID(),
				model: toFixtureModelId(),
				usage: { input_tokens: 100, output_tokens: 1 },
			}),
		"inspection",
	)
	const response = await send("https://fixture.invalid/v1/messages")
	await response.body?.cancel()
}

async function findFixtureIssues(
	scope: InspectionChaosScope,
	crash?: InspectionCrashPoint,
): Promise<ReturnType<typeof toInspectionPassResult>> {
	// start after the newest paid step even when the previous worker never acknowledged it.
	const { kind, options, seed } = scope.scenario
	const { inspectionId } = options.charge
	const savedProgress = await readInspectionProgress(inspectionId, options.topicId)
	const killAt = 1 + Math.floor(createSeededRandom(seed)() * FINDING_TURN_COUNT)
	for (let step = (savedProgress?.pass.step ?? 0) + 1; step <= FINDING_TURN_COUNT; step++) {
		// accept a duplicate fingerprint from the fake provider and require a single receipt.
		await withInspectionCalls(inspectionId, "finder", () =>
			withInspectionStep(
				"finder",
				async () => {
					await simulateProviderCall()
					const next = toInspectionCheckpointFixture(kind, step)
					scope.accepted.push(...next.pass.findings.map((issue) => issue.fingerprint))
					if (step === FINDING_TURN_COUNT) {
						next.pass.ending = { status: "finished", riskPlaces: [] }
					}
					// Interrupt after a durable acceptance and before the next upload.
					await commitInspectionProgress({ options, previous: step - 1, checkpoint: next, dollars: 1 })
				},
				step,
			),
		)
		if (crash === "finding" && step === killAt) {
			await interruptInspectionWorker()
		}
		await retryOperation({ boundary: "storage", operation: "upload", run: async () => {} })
	}
	return toInspectionPassResult(inspectionId, await readInspectionProgress(inspectionId, options.topicId), "finished")
}

async function recheckFixtureIssues(scope: InspectionChaosScope, crash?: InspectionCrashPoint): Promise<void> {
	// load only the database copy and leave a paid recheck cursor for the replacement worker.
	const { options, seed } = scope.scenario
	const inspectionId = options.charge.inspectionId
	const pin = await loadPinnedInspection(inspectionId)
	const savedProgress = await readInspectionProgress(inspectionId, options.topicId)
	if (!savedProgress || !(await readInspectionCommitPages(pin))) {
		throw new Error("Recheck evidence lost")
	}
	// choose a recheck boundary from the reproducible seed.
	const killAt = 1 + Math.floor(createSeededRandom(seed)() * 2)
	for (let step = (savedProgress.rechecks?.spentDollars ?? 0) + 1; step <= 2; step++) {
		const recheckResult = await withInspectionCalls(inspectionId, "recheck", () =>
			withInspectionResult({ step }, async () => {
				await simulateProviderCall()
				return { output: { ok: true }, dollars: 1, outputIssues: [], stopReason: "end_turn" }
			}),
		)
		// Kill after settlement and before the enclosing recheck has written its cursor.
		if (crash === "recheck" && step === killAt) {
			await interruptInspectionWorker()
		}
		savedProgress.rechecks = { spentDollars: step, limitDollars: 2, results: {} }
		await commitInspectionProgress({
			options,
			previous: FINDING_TURN_COUNT + step - 1,
			checkpoint: savedProgress,
			dollars: recheckResult.dollars,
		})
	}
}

export function toInspectionChaosWorkers(
	scopes: Map<string, InspectionChaosScope>,
	crash?: InspectionCrashPoint,
): WorkflowTestWorker[] {
	// use the production retry context with independent random streams and counters.
	async function runWithInspectionFaults<T>(
		inspectionId: string,
		runActivity: (scope: InspectionChaosScope) => Promise<T>,
	): Promise<T> {
		const scope = scopes.get(inspectionId)
		if (!scope) {
			throw new Error("Inspection routed to a different run")
		}
		const {
			metrics,
			random,
			scenario: { rate },
		} = scope
		const rates = inspectionFaultRates({
			NODE_ENV: "test",
			INSPECTION_FAULT_RATES: JSON.stringify({ storage: rate, postgres: rate, model: rate }),
		})
		return inspectionAttempt.run({ metrics, random, rates, durable: true, deadline: Infinity }, () =>
			runActivity(scope),
		)
	}
	// exercise the workflow, Postgres, comparison and publication with no outside services.
	const activities = {
		pinInspectionCommitActivity: async () => "pinned",
		writeInspectionStageActivity: async () => {},
		storeInspectionSnapshotActivity: (inspectionId: string) =>
			runWithInspectionFaults(inspectionId, storeFixtureSnapshot),
		readInspectionContextActivity: async () => ({ releases: [], pages: [], costDollars: 0 }),
		findInspectionFindingsActivity: ({ inspectionId }: InspectionActivityInput) =>
			runWithInspectionFaults(inspectionId, (scope) => findFixtureIssues(scope, crash)),
		recheckInspectionFindingsActivity: ({ inspectionId }: InspectionActivityInput) =>
			runWithInspectionFaults(inspectionId, (scope) => recheckFixtureIssues(scope, crash)),
		compareInspectionFindingsActivity: (input: InspectionActivityInput) =>
			runWithInspectionFaults(input.inspectionId, async () => {
				const comparisonResult = await compareInspectionFindingsActivity(input)
				if (crash === "publication") {
					await interruptInspectionWorker()
				}
				return comparisonResult
			}),
		publishInspectionFallbackActivity: (input: InspectionActivityInput) =>
			runWithInspectionFaults(input.inspectionId, () => publishInspectionFallbackActivity(input)),
		succeedInspectionActivity: (inspectionId: string) =>
			runWithInspectionFaults(inspectionId, () => succeedInspectionActivity(inspectionId)),
		sendInspectionEmailActivity: (inspectionId: string) =>
			runWithInspectionFaults(inspectionId, () => sendInspectionEmailActivity(inspectionId)),
		updateInspectionFieldNotesActivity: async () => {},
		writeInspectionFindingTitlesActivity: async () => {},
		rankInspectionFindingsActivity: async () => {},
		askInspectionRecordingPauseActivity: async () => false,
		recordInspectionPodcastEpisodeTestActivity: async () => ({
			podcastEpisodeId: "fixture",
			isTopicVideoStarted: false,
		}),
		failInspectionActivity: async () => {
			throw new Error("Unexpected Inspection failure")
		},
	}
	const workflowsPath = new URL("./inspectionWorkflowTestFixtures.ts", import.meta.url).pathname
	return [
		{ taskQueue: INSPECTION_TASK_QUEUE, workflowsPath, activities },
		{ taskQueue: INSPECTION_WRITE_TASK_QUEUE, activities },
	]
}
