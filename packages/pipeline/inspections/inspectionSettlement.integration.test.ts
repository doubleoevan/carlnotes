import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { customerCommittedCents } from "@carlnotes/db/inspectionExecution"
import { readInspectionResult, saveInspectionAttempt, saveInspectionResult } from "@carlnotes/db/inspectionModelCalls"
import { inspectionModelCalls, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import * as calls from "@carlnotes/models/inspectionModelCalls"
import * as prices from "@carlnotes/models/litellmProxy"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import { createStoredCheckpointStore } from "./inspectionCheckpoint"
import { chargeInspection, readInspectionStep } from "./inspectionCost"
import {
	commitInspectionProgress,
	readInspectionProgress,
	saveInspectionRecoveryMetrics,
	toInspectionPassResult,
} from "./inspectionProgress"
import { notifyInspectionEnding, publishRecoveredInspection } from "./inspectionPublication"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	startFullInspection,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"

setUpInspectionRecoveryTests()

for (const payer of ["customer", "platform"] as const) {
	for (const step of [1, 2]) {
		test.skipIf(!isIsolatedInspectionDatabase)(
			`${payer} missing response at step ${step} fences retries and settles once after publication`,
			async () => {
				await withInspectionFixture("performance", async (options) => {
					// simulate a lost first response or a crash after a committed report.
					const inspectionId = options.charge.inspectionId
					if (step === 2) {
						await commitInspectionProgress({
							options,
							previous: 0,
							checkpoint: toInspectionCheckpointFixture("performance", 1),
							dollars: 1,
						})
					}
					// reserve the missing response against its original payer.
					await db.update(inspections).set({ inspectionPayer: payer }).where(eq(inspections.id, inspectionId))
					const measurement = pendingInspectionModelAttempt(inspectionId, payer, step)
					await db.insert(inspectionModelCalls).values({
						id: measurement.id,
						inspectionId,
						measurement,
						startedAt: new Date(),
						pendingCents: payer === "customer" ? 100 : 0,
					})
					const publish = { inspectionId, withoutComparison: true }
					expect(await publishRecoveredInspection(publish)).toBe(step === 1 ? "pending" : "published")
					expect(await publishRecoveredInspection({ ...publish, atDeadline: true })).toBe("published")
					// check one terminal event at the amount known at publication.
					const capture = spyOn(monitoring, "captureInspectionEnding").mockImplementation(() => {})
					await Promise.all([notifyInspectionEnding(inspectionId), notifyInspectionEnding(inspectionId)])
					expect(capture).toHaveBeenCalledTimes(1)
					expect(capture).toHaveBeenCalledWith({ kind: "performance", reason: "provider", dollars: step - 1 })
					// Attempt the same selection with the earlier invoice outstanding.
					const full = await startFullInspection(options)
					const writer = createStoredCheckpointStore(full)
					spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("missing cache"))
					spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
					await writer.read()
					await writer.flush?.()
					if (payer === "platform") {
						await expect(
							saveInspectionAttempt(pendingInspectionModelAttempt(full.charge.inspectionId, payer, step)),
						).rejects.toThrow("unconfirmed")
					}
					// apply the original invoice twice after the report is closed.
					const settled = {
						...measurement,
						status: "succeeded" as const,
						costDollars: 0.43,
						durationMs: 200,
						receipt: crypto.randomUUID(),
					}
					await Promise.all([saveInspectionAttempt(settled), saveInspectionAttempt(settled)])
					const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
					expect(inspectionRow?.status).toBe("succeeded")
					expect(inspectionRow?.emailState).toBe("waiting")
					expect(inspectionRow?.reportGaps?.some((item) => item.reason === "provider")).toBe(true)
					expect(Number(inspectionRow?.cost) + (inspectionRow?.customerModelCents ?? 0) / 100).toBeCloseTo(
						step - 1 + 0.43,
					)
				})
			},
			30000,
		)
	}
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"retrying a transaction rolls back every write and an acknowledgement cannot add metrics twice",
	async () => {
		await withInspectionFixture("quality", async (options) => {
			const inspectionId = options.charge.inspectionId
			spyOn(Bun, "sleep").mockResolvedValue(undefined)
			await inspectionAttempt.run({ durable: true, metrics: {}, rates: {}, deadline: Infinity }, async () => {
				// commit a single increment after a series of simulated connection and transaction failures.
				const codes = ["08006", "57P01", "40001", "40P01", "ECONNRESET", "EPIPE"]
				await db.transaction(async (transaction) => {
					await transaction
						.update(inspections)
						.set({ cost: sql`${inspections.cost}+1` })
						.where(eq(inspections.id, inspectionId))
					// simulate a transient rollback until the connection recovers.
					const failureCode = codes.shift()
					if (failureCode) {
						throw Object.assign(new Error("transaction interrupted"), { code: failureCode })
					}
				})
				// merge a replayed observation once and preserve the independent second attempt.
				for (const key of ["one", "one", "two"]) {
					await saveInspectionRecoveryMetrics(
						inspectionId,
						{ postgresRetries: 2, checkpointPeakLag: 5, checkpointLag: 0, outageWaitMs: 3_600_000 },
						key,
					)
				}
				const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
				expect(Number(inspectionRow?.cost)).toBe(1)
				expect(inspectionRow?.recoveryMetrics).toEqual({
					postgresRetries: 4,
					checkpointPeakLag: 5,
					checkpointLag: 0,
					outageWaitMs: 3_600_000,
				})
			})
		})
	},
	30000,
)

test("a large private result sends only numbers and an opaque reference through Temporal", () => {
	const progress = toInspectionCheckpointFixture("performance", 9)
	progress.pass.coveredPaths = Array.from({ length: 9000 }, (_, i) => `private/code/secret-${i}.ts`)
	expect(Buffer.byteLength(JSON.stringify(progress))).toBeGreaterThan(128 * 1024)
	// check the serialized result independently from the private input.
	const findingPassResult = toInspectionPassResult("run-id", progress, "partial")
	expect(findingPassResult).toMatchObject({ inspectionId: "run-id", step: 9, coveredFileCount: 9000, version: 1 })
	expect(Buffer.byteLength(JSON.stringify(findingPassResult))).toBeLessThan(128 * 1024)
	expect(JSON.stringify(findingPassResult)).not.toMatch(/private|pagination|secret|work9/)
	expect(() => toInspectionPassResult("x".repeat(128 * 1024), progress, "finished")).toThrow("payload limit")
})

// block delayed calls from every pre-publication model role.
for (const role of ["architecture", "guidance", "recheck"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(`a delayed ${role} cannot start billing after publication`, async () => {
		await withInspectionFixture("performance", async (options) => {
			// try a delayed paid dispatch after the recording stage starts.
			const inspectionId = options.charge.inspectionId
			await commitInspectionProgress({
				options,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("performance", 1),
				dollars: 1,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			await expect(
				saveInspectionAttempt({ ...pendingInspectionModelAttempt(inspectionId, "platform", 2), role }),
			).rejects.toThrow("already ended")
		})
	})
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"settlement before the reaper deadline credits the original run exactly once",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			const inspectionId = options.charge.inspectionId
			const attempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
			await saveInspectionAttempt(attempt)
			// Deliver the same late invoice twice before publication.
			const receipt = paidInspectionModelAttempt(attempt)
			await Promise.all([saveInspectionAttempt(receipt), saveInspectionAttempt(receipt)])
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(1)
			expect(await publishRecoveredInspection({ inspectionId, withoutComparison: true })).toBe("published")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"two attempts with one invoice cannot both debit a platform Inspection",
	async () => {
		await withInspectionFixture("quality", async (options) => {
			const inspectionId = options.charge.inspectionId
			const receipt = crypto.randomUUID()
			const readReceipt = spyOn(calls, "pendingStepReceipt")
			// Supply the same provider invoice under two different dispatch ids.
			for (const step of [1, 2]) {
				const attempt = pendingInspectionModelAttempt(inspectionId, "platform", step)
				await saveInspectionAttempt(attempt)
				readReceipt.mockReturnValue(paidInspectionModelAttempt(attempt, receipt))
				await commitInspectionProgress({
					options,
					previous: step - 1,
					checkpoint: toInspectionCheckpointFixture("quality", step),
					dollars: 1,
				})
			}
			// keep the distinct findings and only one debit.
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			const steps = await db.select().from(inspectionSteps).where(eq(inspectionSteps.inspectionId, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(1)
			expect(steps.reduce((total, item) => total + Number(item.cost), 0)).toBe(1)
			// Require a consistent snapshot even if the next turn commits between these two reads.
			const transactionSpy = spyOn(db, "transaction")
			expect((await readInspectionProgress(inspectionId, options.topicId))?.pass.findings).toHaveLength(2)
			expect(transactionSpy).toHaveBeenCalledWith(
				expect.any(Function),
				expect.objectContaining({ isolationLevel: "repeatable read" }),
			)
		})
	},
)

for (const role of ["recheck", "fieldNotes"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`a paid ${role} call survives loss of the activity before its cursor write`,
		async () => {
			await withInspectionFixture("quality", async (options) => {
				// run the real schema client and receipt recorder against an offline model.
				const inspectionId = options.charge.inspectionId
				Bun.env.LITELLM_BASE_URL = "http://test.invalid"
				Bun.env.LITELLM_MASTER_KEY = "fixture"
				spyOn(prices, "readLiteLLMModelPrices").mockResolvedValue({
					...pendingInspectionModelAttempt(inspectionId, "platform", 1).rates,
					inputCostPerToken: 0.01,
				})
				const sent = spyOn(globalThis, "fetch").mockImplementation(
					Object.assign(
						async () =>
							Response.json({
								id: crypto.randomUUID(),
								model: "claude-opus",
								type: "message",
								role: "assistant",
								stop_reason: "end_turn",
								content: [{ type: "text", text: JSON.stringify({ ok: true }) }],
								usage: { input_tokens: 100, output_tokens: 1 },
							}),
						{ preconnect: fetch.preconnect },
					),
				)
				const runCall = (
					evidence = "fixture",
				): Promise<import("./schemaLockedInspectionCall").SchemaLockedInspectionCallResult<{ ok: boolean }>> =>
					calls.withInspectionCalls(inspectionId, role, () =>
						sendSchemaLockedInspectionCall({
							inspectionKind: "quality",
							system: writePrompt("{{rule}}", { rule: "Check these lines" }),
							prompt: writePrompt("{{evidence}}", { evidence }),
							outputSchema: z.object({ ok: z.boolean() }),
						}),
					)
				// discard every local variable from the first worker before recovering on a fresh attempt.
				const scope = (): NonNullable<ReturnType<typeof inspectionAttempt.getStore>> => ({
					durable: true,
					deadline: Infinity,
					metrics: {},
					rates: {},
				})
				const first = await inspectionAttempt.run(scope(), runCall)
				expect(first.output).toEqual({ ok: true })
				expect(first.dollars).toBe(1)
				const [inspectionBeforeRetry] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
				expect(Number(inspectionBeforeRetry?.cost)).toBe(1)
				// replay the same request without another model dispatch.
				await inspectionAttempt.run(scope(), async () => {
					const recovered = await runCall()
					expect(recovered.output).toEqual(first.output)
					await commitInspectionProgress({
						options,
						checkpoint: toInspectionCheckpointFixture("quality", 1),
						dollars: recovered.dollars,
						previous: 0,
					})
				})
				// confirm that saving the enclosing step did not recharge the call.
				expect(sent).toHaveBeenCalledTimes(1)
				const [inspectionAfterRetry] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
				expect(Number(inspectionAfterRetry?.cost)).toBe(1)

				// charge distinct evidence independently even when the template matches
				await inspectionAttempt.run(scope(), () => runCall("different evidence"))
				expect(sent).toHaveBeenCalledTimes(2)
			})
		},
	)
}
test.skipIf(!isIsolatedInspectionDatabase)(
	"a settled finder step without a cursor cannot be dispatched twice on a Full retry",
	async () => {
		await withInspectionFixture("quality", async (options) => {
			// reconcile a charge after the original model response was lost.
			const inspectionId = options.charge.inspectionId
			const attempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
			await saveInspectionAttempt(attempt)
			await publishRecoveredInspection({ inspectionId, withoutComparison: true, atDeadline: true })
			await saveInspectionAttempt(paidInspectionModelAttempt(attempt))
			// import the same pin without an available checkpoint.
			const next = await startFullInspection(options)
			spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("missing"))
			spyOn(store, "attachmentExists").mockResolvedValue(false)
			await createStoredCheckpointStore(next).read()
			await expect(
				saveInspectionAttempt(pendingInspectionModelAttempt(next.charge.inspectionId, "platform", 1)),
			).rejects.toThrow("committed")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a published Inspection retains its customer allowance until recording ends",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, ownerId } }) => {
			// reserve the last five dollars of the customer allowance before publishing
			const inspectionFilter = eq(inspections.id, inspectionId)
			await db.update(inspections).set({ inspectionPayer: "customer", customerHoldCents: 500 }).where(inspectionFilter)
			expect(await customerCommittedCents(db, ownerId)).toBe(500)

			// prevent a concurrent chat from taking the recording allowance
			await db.update(inspections).set({ status: "succeeded", stage: "recording" }).where(inspectionFilter)
			expect(await customerCommittedCents(db, ownerId)).toBe(500)
			await db.update(inspections).set({ stage: "done" }).where(inspectionFilter)
			expect(await customerCommittedCents(db, ownerId)).toBe(0)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("a legacy debit survives a lost commit acknowledgement", async () => {
	await withInspectionFixture("performance", async ({ charge }) => {
		// replay a successful transaction before the client receives the result
		const transact = db.transaction.bind(db)
		const retry = spyOn(db, "transaction").mockImplementationOnce(async (run, config) => {
			await transact(run, config)
			return transact(run, config)
		})
		await inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
			chargeInspection({ ...charge, dollars: 1 }),
		)
		expect(retry).toHaveBeenCalled()
		const [inspection] = await db.select().from(inspections).where(eq(inspections.id, charge.inspectionId))
		expect(Number(inspection?.cost)).toBe(1)
	})
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"a lost context acknowledgement retains the gap and the original debit together",
	async () => {
		await withInspectionFixture("quality", async ({ charge }) => {
			// replay the same paid context step after losing the original reply
			const request = {
				...charge,
				dollars: 0.1,
				isPlatformContext: true,
				stepKey: "context",
				payload: { pages: [] },
				gap: { reason: "context" as const },
			}
			await chargeInspection(request)
			await chargeInspection({ ...request, payload: { pages: ["duplicate"] } })
			expect(await readInspectionStep(charge.inspectionId, request.stepKey)).toEqual(request.payload)
			// Reject any new step after the report and episode have both closed.
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "done" })
				.where(eq(inspections.id, charge.inspectionId))
			await chargeInspection({ ...request, stepKey: "late" })
			expect(await readInspectionStep(charge.inspectionId, "late")).toBeUndefined()
			// verify the original amount and omission together
			const [inspection] = await db.select().from(inspections).where(eq(inspections.id, charge.inspectionId))
			expect(Number(inspection?.cost)).toBeCloseTo(0.1)
			expect(inspection?.reportGaps).toEqual([{ reason: "context" }])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a validated output survives missing usage and later settlement",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId } }) => {
			// Save the validated response before its usage arrives.
			const attempt = {
				...pendingInspectionModelAttempt(inspectionId, "platform", 1),
				logicalCallId: "result:test",
				role: "recheck" as const,
			}
			await saveInspectionAttempt(attempt)
			const output = { verified: true }
			await saveInspectionResult({ ...attempt, durationMs: 100 }, output)
			expect(await readInspectionResult(inspectionId, attempt.logicalCallId)).toEqual(output)
			await expect(saveInspectionAttempt({ ...attempt, id: crypto.randomUUID() })).rejects.toThrow("unconfirmed")
			// Accept a later invoice exactly once without disturbing the cached output.
			const receipt = paidInspectionModelAttempt(attempt)
			await saveInspectionAttempt(receipt)
			await saveInspectionAttempt(receipt)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(1)
			expect(await readInspectionResult(inspectionId, attempt.logicalCallId)).toEqual(output)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a receipt arriving before its validated result preserves the paid output",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId } }) => {
			const attempt = {
				...pendingInspectionModelAttempt(inspectionId, "platform", 1),
				logicalCallId: "result:early",
				role: "recheck" as const,
			}
			await saveInspectionAttempt(attempt)
			const paid = paidInspectionModelAttempt(attempt)
			await saveInspectionAttempt(paid)
			// Store an output whose invoice has already been reconciled.
			await saveInspectionResult(paid, { usable: true })
			expect(await readInspectionResult(inspectionId, paid.logicalCallId)).toEqual({ usable: true })
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(1)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("a rerun uses the closest saved result in its resume chain", async () => {
	await withInspectionFixture("quality", async (options) => {
		// Retain both responses so physical row order cannot decide the winner.
		const firstId = options.charge.inspectionId
		const stepKey = "result:recheck:fixture"
		const saveFixtureResult = async (inspectionId: string): Promise<void> => {
			await db.insert(inspectionSteps).values({
				inspectionId,
				topicId: options.topicId,
				stepKey,
				revision: 0,
				payload: { inspectionId },
			})
		}
		// Inherit the only existing result on the first rerun.
		await saveFixtureResult(firstId)
		await db.update(inspections).set({ status: "failed" }).where(eq(inspections.id, firstId))
		const secondId = (await startFullInspection(options)).charge.inspectionId
		await db.update(inspections).set({ resumedFrom: firstId }).where(eq(inspections.id, secondId))
		expect(await readInspectionResult(secondId, stepKey)).toEqual({ inspectionId: firstId })

		// Prefer this run's result, then its direct parent on the next rerun.
		await saveFixtureResult(secondId)
		await db.update(inspections).set({ status: "failed" }).where(eq(inspections.id, secondId))
		const thirdId = (await startFullInspection(options)).charge.inspectionId
		await db.update(inspections).set({ resumedFrom: secondId }).where(eq(inspections.id, thirdId))
		// Keep the older Inspection’s own result intact.
		expect(await readInspectionResult(secondId, stepKey)).toEqual({ inspectionId: secondId })
		expect(await readInspectionResult(thirdId, stepKey)).toEqual({ inspectionId: secondId })
		expect(await readInspectionResult(firstId, stepKey)).toEqual({ inspectionId: firstId })
	})
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"a gateway error with a billable receipt fences the same logical turn",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId } }) => {
			// Save a metered response whose output never reached the worker.
			const attempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
			await saveInspectionAttempt(attempt)
			await saveInspectionAttempt({ ...paidInspectionModelAttempt(attempt), status: "failed" })
			const retry = pendingInspectionModelAttempt(inspectionId, "platform", 1)
			await expect(saveInspectionAttempt(retry)).rejects.toThrow("committed")
		})
	},
)
