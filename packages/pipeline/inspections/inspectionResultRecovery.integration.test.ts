import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { readInspectionResult, saveInspectionAttempt, saveInspectionResult } from "@carlnotes/db/inspectionModelCalls"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import * as calls from "@carlnotes/models/inspectionModelCalls"
import * as prices from "@carlnotes/models/litellmProxy"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { eq } from "drizzle-orm"
import { z } from "zod"
import { chargeInspection, readInspectionStep } from "./inspectionCost"
import { commitInspectionProgress, recordInspectionGap, toInspectionPassResult } from "./inspectionProgress"
import { publishRecoveredInspection } from "./inspectionPublication"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	startFullInspection,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"
import { sendSchemaLockedInspectionCall } from "./schemaLockedInspectionCall"

test("a large private result sends only numbers and an opaque reference through Temporal", () => {
	const progress = toInspectionCheckpointFixture("performance", 9)
	progress.pass.coveredPaths = Array.from({ length: 9000 }, (_, i) => `private/code/secret-${i}.ts`)
	expect(Buffer.byteLength(JSON.stringify(progress))).toBeGreaterThan(128 * 1024)
	// Check the serialized workflow result against its size limit.
	const findingPassResult = toInspectionPassResult("run-id", progress, "partial")
	expect(findingPassResult).toMatchObject({ inspectionId: "run-id", step: 9, coveredFileCount: 9000, version: 1 })
	expect(Buffer.byteLength(JSON.stringify(findingPassResult))).toBeLessThan(128 * 1024)
	expect(JSON.stringify(findingPassResult)).not.toMatch(/private|pagination|secret|work9/)
	expect(() => toInspectionPassResult("x".repeat(128 * 1024), progress, "finished")).toThrow("payload limit")
})

// Fence delayed attempts after publication.
for (const role of ["architecture", "guidance", "recheck"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(`a delayed ${role} cannot start billing after publication`, async () => {
		await withInspectionFixture("performance", async (options) => {
			// Simulate a dispatch that outlives its activity.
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

// Cover the ordinary judgment path and the qualified platform path with separate receipts.
for (const [role, reader, modelId] of [
	["recheck", "anthropicPremium", "claude-fable-5-2"],
	["recheck", "anthropicStandard", "claude-opus-5-6"],
	["fieldNotes", "anthropicStandard", "claude-opus-5-5"],
] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`a paid ${role} call for ${reader} survives loss of the activity before its cursor write`,
		async () => {
			await withInspectionFixture("quality", async (options) => {
				// Exercise the real schema parser over stubbed transport.
				const inspectionId = options.charge.inspectionId
				Bun.env.LITELLM_BASE_URL = "http://test.invalid"
				Bun.env.LITELLM_MASTER_KEY = "fixture"
				// bind the stubbed price and response to the same permitted deployment
				await db.update(inspections).set({ pinnedInspectionModel: reader }).where(eq(inspections.id, inspectionId))
				spyOn(prices, "configuredModelId").mockReturnValue(modelId)
				spyOn(prices, "readLiteLLMModelPrices").mockResolvedValue({
					...pendingInspectionModelAttempt(inspectionId, "platform", 1).rates,
					inputCostPerToken: 0.01,
				})
				// return the paid result without contacting a model provider
				const sent = spyOn(globalThis, "fetch").mockImplementation(
					Object.assign(
						async () =>
							Response.json({
								id: crypto.randomUUID(),
								model: modelId,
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
				// Discard local state before a second attempt.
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
				// Replay identical evidence under the original receipt.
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
				// Verify the stored charge when publication wins the race.
				expect(sent).toHaveBeenCalledTimes(1)
				const [inspectionAfterRetry] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
				expect(Number(inspectionAfterRetry?.cost)).toBe(1)

				// Charge distinct evidence independently.
				await inspectionAttempt.run(scope(), () => runCall("different evidence"))
				expect(sent).toHaveBeenCalledTimes(2)
			})
		},
	)
}

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"a lost context acknowledgement retains the gap and the original debit together",
	async () => {
		await withInspectionFixture("quality", async ({ charge }) => {
			// Replay the same paid context.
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
			// Preserve the original amount.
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
	"a gap recorded after the comparison wrote the findings leaves the report's coverage alone",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId } }) => {
			// read the Inspection's stored gaps
			const readReportGaps = async (): Promise<unknown> => {
				const [inspectionRow] = await db
					.select({ reportGaps: inspections.reportGaps })
					.from(inspections)
					.where(eq(inspections.id, inspectionId))
				return inspectionRow?.reportGaps
			}

			// a running Inspection records a gap until the comparison writes its findings
			await recordInspectionGap(inspectionId, { reason: "context" })
			expect(await readReportGaps()).toEqual([{ reason: "context" }])

			// a comparison retry whose snapshot read degrades after the write changes nothing
			await db.update(inspections).set({ findingsWrittenAt: new Date() }).where(eq(inspections.id, inspectionId))
			await recordInspectionGap(inspectionId, { reason: "reader", items: ["src/work1.ts"] })
			expect(await readReportGaps()).toEqual([{ reason: "context" }])
		})
	},
)
