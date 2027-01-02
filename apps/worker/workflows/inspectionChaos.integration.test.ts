import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { inspectionKinds } from "@carlnotes/contracts/enums"
import { INSPECTION_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import {
	inspectionFindings,
	inspectionModelCalls,
	inspectionReportedFindings,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { users } from "@carlnotes/db/schema/users"
import * as caches from "@carlnotes/db/statusReadCaches"
import * as pages from "@carlnotes/db/visitorPageCaches"
import * as prices from "@carlnotes/models/litellmProxy"
import * as holds from "@carlnotes/models/spendReservations"
import {
	isIsolatedInspectionDatabase,
	seedInspectionRecoveryFixture,
	toInspectionCheckpointFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import * as mail from "@carlnotes/pipeline/inspections/sendInspectionEmail"
import { TEMPORAL_DATA_CONVERTER } from "@carlnotes/pipeline/temporalDataConverter"
import { createConcurrencyLimiter } from "@carlnotes/server/concurrency"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import type { TestWorkflowEnvironment } from "@temporalio/testing"
import { NativeConnection, Worker } from "@temporalio/worker"
import { eq } from "drizzle-orm"
import { STALE_INSPECTIONS } from "../reapedKinds"
import {
	FINDING_TURN_COUNT,
	type InspectionChaosScenario,
	type InspectionChaosScope,
	type InspectionCrashPoint,
	interruptInspectionWorker,
	toFixtureModelId,
	toInspectionChaosScope,
	toInspectionChaosWorkers,
} from "./inspectionChaosTestFixtures"
import { createWorkflowTestEnvironment, runWithTestWorkers } from "./workflowTestFixtures"

const restoreEncryptionSettings = saveEnvSettings(["ENCRYPTION_KEYS"])
const crashWorkerInputJson = Bun.env.INSPECTION_CRASH_CHILD
afterEach(() => {
	mock.restore()
	restoreEncryptionSettings()
})

function stubInspectionDependencies(): void {
	// keep every external service except disposable Postgres and the local Temporal server offline.
	Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`
	spyOn(caches, "clearStatusReads").mockResolvedValue(undefined)
	spyOn(pages, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	spyOn(holds, "releaseUserSpendReservation").mockResolvedValue(undefined)
	spyOn(mail, "sendInspectionEmail").mockResolvedValue(1)
	// price each call at a single dollar and prevent all external price requests.
	spyOn(prices, "readLiteLLMModelPrices").mockResolvedValue({
		inputCostPerToken: 0.01,
		cacheReadInputTokenCost: 0,
		cacheCreationInputTokenCost: 0,
		outputCostPerToken: 0,
	})
	spyOn(prices, "configuredModelId").mockImplementation(toFixtureModelId)
	// skip backoff delays only inside the simulated dependency boundary.
	const sleep = Bun.sleep
	spyOn(Bun, "sleep").mockImplementation(async (delay) => {
		if (!inspectionAttempt.getStore()) {
			await sleep(delay)
		}
	})
}

function startInspectionWorkflow(
	environment: TestWorkflowEnvironment,
	inspectionId: string,
): ReturnType<TestWorkflowEnvironment["client"]["workflow"]["start"]> {
	return environment.client.workflow.start("runInspectionWorkflow", {
		taskQueue: INSPECTION_TASK_QUEUE,
		workflowId: `test-${inspectionId}`,
		args: [{ inspectionId, reservedCents: 0 }],
	})
}

async function verifyPublishedInspection(
	scope: InspectionChaosScope,
	expectedPaidStepCount = FINDING_TURN_COUNT + 2,
): Promise<void> {
	// compare each public fingerprint to the provider's output, independently of database state.
	const { kind, options } = scope.scenario
	const inspectionId = options.charge.inspectionId
	const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
	const acceptedFindings = await db
		.select()
		.from(inspectionReportedFindings)
		.where(eq(inspectionReportedFindings.inspectionId, inspectionId))
	// check the public copy and the charge ledger separately.
	const publishedFindings = await db
		.select()
		.from(inspectionFindings)
		.where(eq(inspectionFindings.topicId, options.topicId))
	const storedSteps = await db.select().from(inspectionSteps).where(eq(inspectionSteps.inspectionId, inspectionId))
	const expectedFingerprints = Array.from(
		{ length: Math.min(expectedPaidStepCount, FINDING_TURN_COUNT) },
		(_, index) => toInspectionCheckpointFixture(kind, index + 1).pass.findings[0]?.fingerprint ?? "",
	).sort()
	expect(inspectionRow?.status).toBe("succeeded")
	expect(inspectionRow?.emailState).toBe("sent")
	// detect duplicate receipts, extra spend and both missing and duplicate findings.
	expect(Number(inspectionRow?.cost)).toBe(expectedPaidStepCount)
	const modelCalls = await db
		.select()
		.from(inspectionModelCalls)
		.where(eq(inspectionModelCalls.inspectionId, inspectionId))
	expect(modelCalls).toHaveLength(expectedPaidStepCount)
	expect(new Set(modelCalls.map((call) => call.measurement.logicalCallId)).size).toBe(expectedPaidStepCount)
	expect(
		modelCalls.every((call) => call.measurement.status === "succeeded" && call.measurement.costDollars === 1),
	).toBe(true)
	// verify step identities as well as the final sum.
	expect(storedSteps.filter((step) => Number(step.cost) > 0)).toHaveLength(expectedPaidStepCount)
	expect(storedSteps.reduce((total, storedStep) => total + Number(storedStep.cost), 0)).toBe(expectedPaidStepCount)
	expect(acceptedFindings.map((issue) => issue.fingerprint).sort()).toEqual(expectedFingerprints)
	expect(publishedFindings.map((issue) => issue.fingerprint).sort()).toEqual(expectedFingerprints)
	for (const fingerprint of scope.accepted) {
		expect(expectedFingerprints).toContain(fingerprint)
	}
}

// Let only one result waiter advance the shared test clock while the workflows run concurrently.
const waitForTestClock = createConcurrencyLimiter(1)

async function runInspectionScenario(
	environment: TestWorkflowEnvironment,
	scopes: Map<string, InspectionChaosScope>,
	input: Omit<InspectionChaosScenario, "options">,
	totals: Record<string, number>,
): Promise<void> {
	// Associate a distinct owner and deterministic fault stream with each concurrent run.
	const options = await seedInspectionRecoveryFixture(input.kind)
	const inspectionId = options.charge.inspectionId
	const scope = toInspectionChaosScope({ ...input, options })
	scopes.set(inspectionId, scope)
	try {
		// run the complete workflow before checking every accepted fingerprint.
		const workflowHandle = await startInspectionWorkflow(environment, inspectionId)
		await waitForTestClock(() => workflowHandle.result())
		await verifyPublishedInspection(scope)
		expect(scope.accepted).toHaveLength(2 * FINDING_TURN_COUNT)

		// Keep the exhausted third turn in the matrix as an activity retry regression.
		if (input.kind === "security" && input.rate === 0.2 && input.seed === 27) {
			const history = await workflowHandle.fetchHistory()
			expect(history.events?.some((event) => (event.activityTaskStartedEventAttributes?.attempt ?? 0) > 1)).toBe(true)
		}
		// Aggregate retries only after the run has passed every assertion.
		for (const [name, count] of Object.entries(scope.metrics)) {
			totals[name] = (totals[name] ?? 0) + count
		}
	} catch (error) {
		throw new Error(`Replay Inspection scenario ${JSON.stringify(input)}`, { cause: error })
	} finally {
		// remove the account even when a seed fails.
		scopes.delete(inspectionId)
		await db.delete(users).where(eq(users.id, options.charge.billedUserId))
	}
}

test.skipIf(!isIsolatedInspectionDatabase || !!crashWorkerInputJson)(
	"concurrent Inspections publish exactly once across all seeds and fault rates",
	async () => {
		stubInspectionDependencies()
		const environment = await createWorkflowTestEnvironment()
		const scopes = new Map<string, InspectionChaosScope>()
		try {
			await runWithTestWorkers(environment, toInspectionChaosWorkers(scopes), async () => {
				for (const kind of inspectionKinds) {
					for (const [rate, count] of [
						[0.05, 200],
						[0.2, 50],
					] as const) {
						// Interleave eight independent workflows on the same worker.
						const totals: Record<string, number> = {}
						for (let seedOffset = 0; seedOffset < count; seedOffset += 8) {
							const inputs = Array.from({ length: Math.min(count - seedOffset, 8) }, (_, i) => ({
								kind,
								seed: seedOffset + i + 1,
								rate,
							}))
							await Promise.all(inputs.map((input) => runInspectionScenario(environment, scopes, input, totals)))
						}
						// require real retries at every configured boundary.
						console.info("Inspection chaos", kind, rate, count, JSON.stringify(totals))
						for (const boundary of ["model", "storage", "postgres"]) {
							expect(totals[`${boundary}Retries`]).toBeGreaterThan(0)
						}
					}
				}
			})
		} finally {
			// stop the local server after the workers drain.
			await environment.teardown()
		}
	},
	1_200_000,
)

type CrashWorkerInput = { scenario: InspectionChaosScenario; address: string; point: InspectionCrashPoint }
test.skipIf(!isIsolatedInspectionDatabase || !crashWorkerInputJson)(
	"isolated Inspection crash child",
	async () => {
		// stop midway through the comparison transaction or at the selected activity boundary.
		stubInspectionDependencies()
		const { scenario, address, point } = JSON.parse(crashWorkerInputJson ?? "{}") as CrashWorkerInput
		if (!address.startsWith("127.0.0.1:") && !address.startsWith("localhost:")) {
			throw new Error("Use the local test server")
		}
		// Connect only to the parent’s disposable server.
		const connection = await NativeConnection.connect({ address })
		const scopes = new Map([[scenario.options.charge.inspectionId, toInspectionChaosScope(scenario)]])
		if (point === "comparison") {
			const runTransaction = db.transaction.bind(db)
			spyOn(db, "transaction").mockImplementation((run, config) =>
				runTransaction(async (transaction) => {
					// Interrupt the transaction before its commit reaches Postgres.
					const transactionResult = await run(transaction)
					if (transactionResult && typeof transactionResult === "object" && "isWritten" in transactionResult) {
						await interruptInspectionWorker()
					}
					return transactionResult
				}, config),
			)
		}
		// Disable sticky execution so a second worker can replay immediately.
		await Promise.all(
			toInspectionChaosWorkers(scopes, point).map(async (worker) => {
				const polling = await Worker.create({
					...worker,
					maxCachedWorkflows: 0,
					connection,
					dataConverter: TEMPORAL_DATA_CONVERTER,
				})
				await polling.run()
			}),
		)
	},
	120_000,
)

async function killInspectionWorkerAtCrashPoint(input: CrashWorkerInput): Promise<void> {
	// Kill only the test process that signals from the requested point.
	const processHandle = Bun.spawn(
		[
			process.execPath,
			"test",
			"apps/worker/workflows/inspectionChaos.integration.test.ts",
			"-t",
			"isolated Inspection crash child",
		],
		{
			env: { ...Bun.env, INSPECTION_CRASH_CHILD: JSON.stringify(input) },
			stdout: "inherit",
			stderr: "inherit",
			ipc(message) {
				if (message === "interrupt") {
					processHandle.kill("SIGKILL")
				}
			},
		},
	)
	await processHandle.exited
	expect(processHandle.signalCode).toBe("SIGKILL")
}

for (const [index, point] of (["finding", "recheck", "comparison", "publication"] as const).entries()) {
	test.skipIf(!isIsolatedInspectionDatabase || !!crashWorkerInputJson)(
		`recover a SIGKILL during ${point}`,
		async () => {
			// resume from the last committed turn, including a committed but unacknowledged publication.
			stubInspectionDependencies()
			const environment = await createWorkflowTestEnvironment()
			const options = await seedInspectionRecoveryFixture(inspectionKinds[index] ?? "quality")
			const scenario: InspectionChaosScenario = {
				options,
				kind: options.inspectionKind ?? "quality",
				rate: 0.05,
				seed: 1319 + index * 113,
			}
			const inspectionId = options.charge.inspectionId
			const scope = toInspectionChaosScope(scenario)
			try {
				// Restart the same queues with an empty worker cache.
				const workflowHandle = await startInspectionWorkflow(environment, inspectionId)
				await killInspectionWorkerAtCrashPoint({ scenario, point, address: environment.address })
				await runWithTestWorkers(environment, toInspectionChaosWorkers(new Map([[inspectionId, scope]])), () =>
					workflowHandle.result(),
				)
				await verifyPublishedInspection(scope)
			} finally {
				// Dispose of this isolated server and owner.
				await environment.teardown()
				await db.delete(users).where(eq(users.id, options.charge.billedUserId))
			}
		},
		420_000,
	)
}

test.skipIf(!isIsolatedInspectionDatabase || !!crashWorkerInputJson)(
	"the reaper publishes accepted work after a hard kill without a replacement worker",
	async () => {
		// Expire a killed pass after its restart has been spent.
		stubInspectionDependencies()
		const environment = await createWorkflowTestEnvironment()
		const options = await seedInspectionRecoveryFixture("quality")
		const scenario: InspectionChaosScenario = { options, kind: "quality", rate: 0.05, seed: 917 }
		const { inspectionId, billedUserId } = options.charge
		try {
			// leave the reaper as the only remaining writer.
			const workflowHandle = await startInspectionWorkflow(environment, inspectionId)
			await killInspectionWorkerAtCrashPoint({ scenario, point: "finding", address: environment.address })
			await workflowHandle.terminate()
			// use the last committed revision to check recovered evidence.
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			const revision = inspectionRow?.progressRevision ?? 0
			expect(revision).toBeGreaterThan(0)
			await STALE_INSPECTIONS.failRow(
				{
					id: inspectionId,
					billedUserId,
					progressRevision: revision,
					inspectionKind: "quality",
					stage: "finding",
					cost: String(revision),
					workflowId: workflowHandle.workflowId,
					startedAt: new Date(),
					restartState: "used",
				},
				"reaped",
			)
			await verifyPublishedInspection(toInspectionChaosScope(scenario), revision)
		} finally {
			await environment.teardown()
			await db.delete(users).where(eq(users.id, billedUserId))
		}
	},
	180_000,
)
