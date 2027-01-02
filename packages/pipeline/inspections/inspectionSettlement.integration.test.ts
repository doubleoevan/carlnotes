import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { customerCommittedCents } from "@carlnotes/db/inspectionExecution"
import { closeInterruptedInspectionAttempts, saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { inspectionModelCalls, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import * as calls from "@carlnotes/models/inspectionModelCalls"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq, sql } from "drizzle-orm"
import { createStoredCheckpointStore } from "./inspectionCheckpoint"
import { chargeInspection } from "./inspectionCost"
import { commitInspectionProgress, readInspectionProgress, saveInspectionRecoveryMetrics } from "./inspectionProgress"
import { notifyInspectionEnding, publishRecoveredInspection } from "./inspectionPublication"
import {
	isIsolatedInspectionDatabase,
	loadCommittedCents,
	toInspectionCheckpointFixture,
} from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	startFullInspection,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"carry old pending calls but round only this month's costs per Inspection",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId } }) => {
			// Close the Inspection without a remaining customer hold.
			await db
				.update(inspections)
				.set({ inspectionPayer: "customer", status: "succeeded", stage: "done" })
				.where(eq(inspections.id, inspectionId))
			const old = new Date("2020-01-02T00:00:00Z")
			const current = new Date()
			const rows = [
				{ startedAt: old, costDollars: 12, pendingCents: 0 },
				{ startedAt: old, costDollars: null, pendingCents: 17 },
				{ startedAt: current, costDollars: 0.001, pendingCents: 0 },
				{ startedAt: current, costDollars: 0.002, pendingCents: 0 },
			]
			// Insert through the same compatibility trigger used by in-flight workers.
			const owners = await db
				.insert(inspectionModelCalls)
				.values(
					rows.map(({ startedAt, costDollars, pendingCents }, index) => {
						const measurement = pendingInspectionModelAttempt(inspectionId, "customer", index + 1)
						return {
							id: measurement.id,
							inspectionId,
							startedAt,
							pendingCents,
							measurement: { ...measurement, costDollars },
						}
					}),
				)
				.returning({ owner: inspectionModelCalls.ownerId })
			expect(owners.map(({ owner }) => owner)).toEqual(rows.map(() => ownerId))
			expect(await customerCommittedCents(db, ownerId)).toBe(18)
		})
	},
)

for (const payer of ["customer", "platform"] as const) {
	for (const step of [1, 2]) {
		test.skipIf(!isIsolatedInspectionDatabase)(
			`${payer} missing response at step ${step} settles once after publication, beside a retry`,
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
					// Send the platform's lost request again, because the new Inspection closed it.
					if (payer === "platform") {
						await saveInspectionAttempt(pendingInspectionModelAttempt(full.charge.inspectionId, payer, step))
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
	"a late bill replaces the hold of a request that a stopped worker left open",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId } }) => {
			await db
				.update(inspections)
				.set({ stage: "finding", findingBudgetCents: 1000 })
				.where(eq(inspections.id, inspectionId))

			// keep the hold once the request is closed, however often a worker closes it
			const openAttempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
			await saveInspectionAttempt(openAttempt, 250)
			await Promise.all([
				closeInterruptedInspectionAttempts(inspectionId),
				closeInterruptedInspectionAttempts(inspectionId),
			])
			expect(await loadCommittedCents(inspectionId)).toBe(250)

			// ignore a late outcome that has no bill
			await saveInspectionAttempt({ ...openAttempt, durationMs: 100 })
			expect(await loadCommittedCents(inspectionId)).toBe(250)
			// count the dollar of a bill that arrives twice once
			const lateBill = paidInspectionModelAttempt(openAttempt)
			await Promise.all([saveInspectionAttempt(lateBill), saveInspectionAttempt(lateBill)])
			expect(await loadCommittedCents(inspectionId)).toBe(100)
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
					// Deliberately overstate the primary price. The alternate invoice wins.
					dollars: 3,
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
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId } }) => {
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
