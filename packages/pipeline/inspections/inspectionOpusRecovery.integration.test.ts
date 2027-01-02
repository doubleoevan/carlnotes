import { expect, spyOn, test } from "bun:test"
import { inspectionModelNote } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import * as execution from "@carlnotes/db/inspectionExecution"
import { saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { inspectionModelCalls, inspections } from "@carlnotes/db/schema/inspections"
import { customerGrant } from "@carlnotes/models/inspectionGrantTestFixtures"
import { inspectionFetch, withInspectionCalls, withInspectionResult } from "@carlnotes/models/inspectionModelCalls"
import * as prices from "@carlnotes/models/litellmProxy"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { eq } from "drizzle-orm"
import { isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import {
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()
const isolated = test.skipIf(!isIsolatedInspectionDatabase)
const primaryOpusModelId = "claude-opus-5-6"
const fallbackOpusModelId = "claude-opus-5-5"

isolated(
	"a paid schema failure permits one retry and one 5.5 response, then reuses only validated output",
	async () => {
		await withInspectionFixture("security", async ({ charge: { inspectionId } }) => {
			const primaryAiModelAlias = "health-inspection-security"
			const requestedAliases: string[] = []
			const rates = {
				inputCostPerToken: 0.000004,
				outputCostPerToken: 0.00002,
				cacheReadInputTokenCost: 0.0000002,
				cacheCreationInputTokenCost: 0.000005,
			}
			const fallbackRates = { ...rates }
			// bind the real dispatcher to a deterministic, offline Messages provider
			spyOn(prices, "configuredModelId").mockImplementation((price) =>
				price === fallbackRates ? fallbackOpusModelId : primaryOpusModelId,
			)
			spyOn(prices, "readLiteLLMModelPrices").mockImplementation(async (name) =>
				name === primaryAiModelAlias ? rates : fallbackRates,
			)
			const send = inspectionFetch(
				primaryAiModelAlias,
				"xhigh",
				async (_, init) => {
					const { model: requestedAlias } = await new Response(init?.body).json()
					requestedAliases.push(requestedAlias)
					return Response.json({
						id: crypto.randomUUID(),
						model: requestedAlias === primaryAiModelAlias ? primaryOpusModelId : fallbackOpusModelId,
						stop_reason: requestedAlias === primaryAiModelAlias ? "schema_enforcement_failed" : "end_turn",
						usage: { input_tokens: 500, output_tokens: 400 },
					})
				},
				"inspection",
			)
			// simulate a second activity reading exactly the same evidence
			const read = (): Promise<{ output: unknown }> =>
				inspectionAttempt.run({ metrics: {}, rates: {}, deadline: Infinity, durable: true }, () =>
					withInspectionCalls(inspectionId, "guidance", () =>
						withInspectionResult({ fixture: "opus" }, async () => {
							const response = await send("https://fixture.invalid/", {
								body: JSON.stringify({ model: primaryAiModelAlias, max_tokens: 500 }),
							})
							const answer = await response.json()
							return { output: answer.model, stopReason: answer.stop_reason, outputIssues: [], dollars: 0.03 }
						}),
					),
				)
			// keep the charged stops separate from the accepted response
			expect((await read()).output).toBe(fallbackOpusModelId)
			expect((await read()).output).toBe(fallbackOpusModelId)
			expect(requestedAliases).toEqual([primaryAiModelAlias, primaryAiModelAlias, "inspection-opus-5-5-xhigh"])
			// count the three charges once across both activities
			const [run] = await db
				.select({ cost: inspections.cost })
				.from(inspections)
				.where(eq(inspections.id, inspectionId))
			expect(Number(run?.cost)).toBeCloseTo(0.03, 6)
		})
	},
)

isolated(
	"an authenticated customer retention rejection survives settlement and leaves other Inspections alone",
	async () => {
		await withInspectionFixture("security", async ({ charge: { inspectionId } }) => {
			const attempt = { ...pendingInspectionModelAttempt(inspectionId, "customer", 1), modelId: primaryOpusModelId }
			// represent the original reservation without injecting a live customer grant
			await db
				.update(inspections)
				.set({ inspectionPayer: "customer", recoveryMetrics: { baseline: 1 } })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(inspectionModelCalls)
				.values({ id: attempt.id, inspectionId, measurement: attempt, startedAt: new Date(), pendingCents: 50 })
			await saveInspectionAttempt({
				...attempt,
				status: "failed",
				stopReason: "data_retention",
				costDollars: 0,
				durationMs: 2,
			})
			// verify the durable note and the original metric
			const [run] = await db
				.select({ metrics: inspections.recoveryMetrics })
				.from(inspections)
				.where(eq(inspections.id, inspectionId))
			expect(run?.metrics).toEqual({ baseline: 1, opusRetentionFallback: 1 })
			expect(inspectionModelNote(run?.metrics)).toContain("Claude Opus 5.5")
		})
	},
)

isolated("a queued customer retry observes a sibling's retention pin before reserving another call", async () => {
	await withInspectionFixture("security", async ({ charge: { inspectionId, billedUserId: ownerId } }) => {
		const firstAttempt = { ...pendingInspectionModelAttempt(inspectionId, "customer", 1), modelId: primaryOpusModelId }
		const grant = {
			...customerGrant,
			ownerId,
			modelId: primaryOpusModelId,
			credential: { provider: "anthropic" as const, apiKey: "fixture" },
		}
		const currentGrant = spyOn(execution, "inspectionGrant").mockResolvedValue(grant)
		// Settle one schema failure before a different call activates the retention route.
		await db
			.update(inspections)
			.set({ inspectionPayer: "customer", customerHoldCents: 100 })
			.where(eq(inspections.id, inspectionId))
		await saveInspectionAttempt(firstAttempt, 10)
		await saveInspectionAttempt({
			...firstAttempt,
			status: "failed",
			stopReason: "schema_enforcement_failed",
			costDollars: 0,
			durationMs: 2,
		})
		currentGrant.mockResolvedValue({ ...grant, requiresOpus55: true })
		// Reject both a stale retry and a queued first call without leaving a hold for either.
		const retryAttempt = { ...firstAttempt, id: crypto.randomUUID() }
		const queuedAttempt = { ...pendingInspectionModelAttempt(inspectionId, "customer", 2), modelId: primaryOpusModelId }
		await expect(saveInspectionAttempt(retryAttempt, 10)).rejects.toThrow("previous Opus")
		await expect(saveInspectionAttempt(queuedAttempt, 10)).rejects.toThrow("previous Opus")
		await saveInspectionAttempt({ ...retryAttempt, modelId: fallbackOpusModelId, opusFallback: "data_retention" }, 10)
		// Check that only the original charge and the new route reached storage.
		const rows = await db
			.select({ hold: inspectionModelCalls.pendingCents })
			.from(inspectionModelCalls)
			.where(eq(inspectionModelCalls.inspectionId, inspectionId))
		expect(rows.map((row) => row.hold).sort((a, b) => a - b)).toEqual([0, 10])
	})
})

isolated("a resumed finder uses its previous refusal to start on 5.5 and never repeats a successful turn", async () => {
	await withInspectionFixture("security", async ({ charge: { inspectionId } }) => {
		const firstAttempt = { ...pendingInspectionModelAttempt(inspectionId, "platform", 1), modelId: primaryOpusModelId }
		await saveInspectionAttempt(firstAttempt)
		await saveInspectionAttempt({
			...firstAttempt,
			status: "failed",
			stopReason: "cyber_refusal",
			costDollars: 0.01,
			durationMs: 4,
			receipt: crypto.randomUUID(),
		})
		// resume the same logical turn with a new dispatch id
		const resumedAttempt = { ...firstAttempt, id: crypto.randomUUID() }
		await expect(saveInspectionAttempt(resumedAttempt)).rejects.toThrow("previous Opus")
		const fallbackAttempt = { ...resumedAttempt, modelId: fallbackOpusModelId, opusFallback: "cyber_refusal" as const }
		await saveInspectionAttempt(fallbackAttempt)
		// fence unresolved and successful fallback calls independently
		const duplicateAttempt = { ...fallbackAttempt, id: crypto.randomUUID() }
		await expect(saveInspectionAttempt(duplicateAttempt)).rejects.toThrow("committed")
		await saveInspectionAttempt({
			...fallbackAttempt,
			status: "succeeded",
			costDollars: 0.01,
			durationMs: 2,
			receipt: crypto.randomUUID(),
		})
		await expect(saveInspectionAttempt(duplicateAttempt)).rejects.toThrow("committed")
	})
})
