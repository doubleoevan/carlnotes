import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import * as store from "@carlnotes/db/store"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { eq } from "drizzle-orm"
import { createStoredCheckpointStore } from "./inspectionCheckpoint"
import { commitInspectionProgress, readInspectionProgress } from "./inspectionProgress"
import { publishRecoveredInspection } from "./inspectionPublication"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"a 90 second Postgres outage after a finder response drains without a second model call",
	async () => {
		await withInspectionFixture("quality", async (checkpointOptions) => {
			// Advance only the retry clock while the database boundary is completely unavailable.
			const inspectionId = checkpointOptions.charge.inspectionId
			const writer = createStoredCheckpointStore({ ...checkpointOptions, heartbeat: () => {} })
			spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
			await writer.write(toInspectionCheckpointFixture("quality", 1), 1)
			// Hold every Postgres operation offline for ninety virtual seconds.
			const outageStartedAtMs = Date.now()
			let nowMs = outageStartedAtMs
			spyOn(Date, "now").mockImplementation(() => nowMs)
			spyOn(Bun, "sleep").mockImplementation(async (delayMs) => {
				nowMs += Number(delayMs)
			})
			// Restore Postgres during the final flush.
			const metrics: Record<string, number> = {}
			const rates = {
				get postgres(): number {
					return nowMs - outageStartedAtMs < 90_000 ? 1 : 0
				},
			}
			await inspectionAttempt.run(
				{ rates, metrics, durable: true, deadline: outageStartedAtMs + 180_000 },
				async () => {
					// The step must return control to the activity before its ordinary retry window can multiply.
					const answer = toInspectionCheckpointFixture("quality", 2)
					await expect(writer.write(answer, 1)).rejects.toThrow()
					expect(nowMs - outageStartedAtMs).toBeLessThanOrEqual(60_000)
					await writer.flush?.()
				},
			)
			// Verify every committed issue and charge.
			expect(nowMs - outageStartedAtMs).toBeGreaterThanOrEqual(90_000)
			expect(metrics.postgresRetries).toBeGreaterThan(5)
			expect((await readInspectionProgress(inspectionId, checkpointOptions.topicId))?.pass.findings).toHaveLength(2)
			expect(await publishRecoveredInspection({ inspectionId, withoutComparison: true })).toBe("published")
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(2)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"ten minutes of failed object storage cannot delay durable acceptance or publication",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Drive a ten-minute outage with a simulated clock.
			const inspectionId = checkpointOptions.charge.inspectionId
			const outageStartedAtMs = Date.now()
			let nowMs = outageStartedAtMs
			const metrics: Record<string, number> = {}
			const rates = {
				get storage(): number {
					return nowMs - outageStartedAtMs < 600_000 ? 1 : 0
				},
			}
			spyOn(Date, "now").mockImplementation(() => nowMs)
			spyOn(Bun, "sleep").mockImplementation(async (delayMs) => {
				nowMs += Number(delayMs)
			})
			const send = spyOn(store, "uploadAttachment").mockImplementation(() =>
				retryOperation({ boundary: "storage", operation: "upload", run: async () => {} }),
			)
			// Keep the provider available while uploads fail.
			await inspectionAttempt.run(
				{ metrics, rates, durable: true, deadline: outageStartedAtMs + 900_000 },
				async () => {
					const writer = createStoredCheckpointStore({ ...checkpointOptions, heartbeat: () => {} })
					for (let step = 1; step <= 12; step++) {
						await writer.write(toInspectionCheckpointFixture("performance", step), 1)
						await writer.flush?.()
					}
					expect(await publishRecoveredInspection({ inspectionId, withoutComparison: true })).toBe("published")
				},
			)
			// Cover both missing and unreadable cached checkpoints.
			expect(nowMs - outageStartedAtMs).toBeGreaterThanOrEqual(600_000)
			expect(send).toHaveBeenCalled()
			expect(metrics.checkpointFailures).toBeGreaterThan(5)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(12)
			expect(
				await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, checkpointOptions.topicId)),
			).toHaveLength(12)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"restored progress advances from the newest revision and consumes each outage wait once",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Advance beyond the worker's initial pin and pause on the second revision.
			const inspectionId = checkpointOptions.charge.inspectionId
			const first = toInspectionCheckpointFixture("performance", 1)
			const second = toInspectionCheckpointFixture("performance", 2)
			const nowMs = Date.now()
			second.pass.outagePausedAt = nowMs - 60000
			second.pass.passDeadlineAt = nowMs - 10000
			await commitInspectionProgress({ options: checkpointOptions, checkpoint: first, previous: 0, dollars: 1 })
			await commitInspectionProgress({ options: checkpointOptions, checkpoint: second, previous: 1, dollars: 1 })
			// Resume using a stale pin after the pause and a lost checkpoint.
			spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("lost"))
			spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
			const restored = createStoredCheckpointStore({ ...checkpointOptions, progressRevision: 1, heartbeat: () => {} })
			const checkpoint = await restored.read()
			if (!checkpoint) {
				throw new Error("Missing progress")
			}
			// Resume from the last saved revision.
			expect(checkpoint.revision).toBe(2)
			await restored.write(checkpoint, 0)
			await restored.flush?.()
			// Reject a conflicting write to a newer checkpoint.
			const savedProgress = await readInspectionProgress(inspectionId, checkpointOptions.topicId)
			expect(savedProgress?.revision).toBe(3)
			expect(savedProgress?.pass.passDeadlineAt).toBeGreaterThanOrEqual(nowMs + 50000)
			expect(savedProgress?.pass.outagePausedAt).toBeUndefined()
			expect((await restored.read())?.pass.passDeadlineAt).toBe(savedProgress?.pass.passDeadlineAt)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"an exhausted legacy upload never bills the same checkpoint twice",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Recreate the old checkpoint writer after its first upload fails.
			const legacy = { ...checkpointOptions, progressRevision: null }
			const checkpoint = toInspectionCheckpointFixture("performance", 2)
			spyOn(store, "uploadAttachment").mockRejectedValueOnce(new Error("upload failed")).mockResolvedValue(undefined)
			const write = (): Promise<void> =>
				inspectionAttempt.run({ rates: {}, metrics: {}, deadline: Infinity }, () =>
					createStoredCheckpointStore(legacy).write(checkpoint, 1),
				)
			await expect(write()).rejects.toThrow("upload failed")
			await write()
			// A recheck can consume its allowance without returning a judgment.
			checkpoint.rechecks = { results: {}, spentDollars: 1, limitDollars: 5 }
			await write()
			checkpoint.rechecks.spentDollars = 2
			await write()
			// Replay the last write without doubling its charge.
			await write()
			const [inspectionRow] = await db
				.select()
				.from(inspections)
				.where(eq(inspections.id, checkpointOptions.charge.inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(3)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a committed tool turn survives a crash before its object upload",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Commit active context and its debit before any cache write.
			const checkpoint = toInspectionCheckpointFixture("performance", 1)
			checkpoint.pass.messages = [
				{ role: "user", content: "active subject" },
				{ role: "assistant", content: "tool request" },
				{ role: "user", content: "completed tool output" },
			]
			await commitInspectionProgress({ options: checkpointOptions, previous: 0, checkpoint, dollars: 1 })
			spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("missing checkpoint"))
			// Restore the next turn from the same revision that owns the charge.
			const resumed = createStoredCheckpointStore({ ...checkpointOptions, progressRevision: 1, heartbeat: () => {} })
			const restored = await resumed.read()
			expect(restored?.pass.messages).toEqual(checkpoint.pass.messages)
			expect(restored?.pass.step).toBe(1)
			expect(restored?.pass.spentDollars).toBe(1)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("restoring private reports respects a committed rejection", async () => {
	await withInspectionFixture("performance", async (checkpointOptions) => {
		// Lose the worker after guidance rejected a previously committed report.
		const checkpoint = toInspectionCheckpointFixture("performance", 1)
		await commitInspectionProgress({ options: checkpointOptions, previous: 0, checkpoint, dollars: 1 })
		checkpoint.excludedFindingFingerprints = checkpoint.pass.findings.map(
			(inspectionFinding) => inspectionFinding.fingerprint,
		)
		checkpoint.pass.findings = []
		// Reload the encrypted cursor without an object checkpoint.
		await commitInspectionProgress({ options: checkpointOptions, previous: 1, checkpoint, dollars: 0 })
		const recovered = await readInspectionProgress(checkpointOptions.charge.inspectionId, checkpointOptions.topicId)
		expect(recovered?.pass.findings).toEqual([])
		// Keep the replacement identity when matching recovers a prior symbol name.
		const replacementFinding = toInspectionCheckpointFixture("performance", 2).pass.findings[0]
		if (!replacementFinding) {
			throw Error("Missing replacement finding")
		}
		// Restore only the committed replacement after another restart.
		const checkpointStore = createStoredCheckpointStore({ ...checkpointOptions, progressRevision: 2 })
		await checkpointStore.read()
		checkpoint.pass.findings = [replacementFinding]
		await checkpointStore.write(checkpoint, 0)
		const restoredCheckpoint = await readInspectionProgress(
			checkpointOptions.charge.inspectionId,
			checkpointOptions.topicId,
		)
		expect(restoredCheckpoint?.pass.findings).toEqual([replacementFinding])
	})
})
