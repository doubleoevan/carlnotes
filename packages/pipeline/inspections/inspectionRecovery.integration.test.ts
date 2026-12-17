import { expect, spyOn, test } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import { db } from "@carlnotes/db"
import {
	inspectionFindings,
	inspectionReportedFindings,
	inspectionSteps,
	inspections,
} from "@carlnotes/db/schema/inspections"
import { pendingObjectDeletions } from "@carlnotes/db/schema/storage"
import { topics } from "@carlnotes/db/schema/topics"
import * as store from "@carlnotes/db/store"
import { inspectionAttempt, retryOperation } from "@carlnotes/server/inspectionRetry"
import { encryptPrivateBytes } from "@carlnotes/server/privateBytes"
import { eq, sql } from "drizzle-orm"
import { createStoredCheckpointStore, type StoredCheckpointOptions } from "./inspectionCheckpoint"
import { readInspectionCommitPages, saveInspectionCommitPages } from "./inspectionCommitPages"
import { commitInspectionProgress, readInspectionProgress } from "./inspectionProgress"
import { publishRecoveredInspection } from "./inspectionPublication"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	isIsolatedInspectionDatabase,
	toInspectionCheckpointFixture,
} from "./inspectionRecoveryFixtures"
import {
	setUpInspectionRecoveryTests,
	startFullInspection,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"
import { findInspectionResumeSource } from "./inspectionResumeSource"
import { loadPinnedInspection } from "./pinnedInspection"

setUpInspectionRecoveryTests()

async function verifyRecoveryWithoutCheckpoint(options: StoredCheckpointOptions, kind: InspectionKind): Promise<void> {
	// store evidence larger than a workflow payload, then lose object storage.
	const {
		topicId,
		charge: { inspectionId },
	} = options
	const pin = await loadPinnedInspection(inspectionId)
	const snapshotFiles = new Map([["src/work.ts", "sample".repeat(400000)]])
	await saveInspectionCommitPages(pin, { snapshotFiles, treeEntries: [{ path: "src/work.ts", size: 2400000 }] })
	const unavailable = spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("checkpoint lost"))
	expect((await readInspectionCommitPages(pin))?.snapshotFiles.get("src/work.ts")?.length).toBe(2400000)

	// exercise each injected boundary before accepting the same turn twice.
	for (let step = 1; step <= 23; step++) {
		await retryOperation({ boundary: "storage", operation: "upload", run: async () => step })
		const checkpoint = await retryOperation({
			boundary: "model",
			operation: "turn",
			run: async () => toInspectionCheckpointFixture(kind, step),
		})
		const commit = (): Promise<number> =>
			commitInspectionProgress({ options, previous: step - 1, checkpoint, dollars: 1 })
		const commitResults = await Promise.allSettled([commit(), commit()])
		expect(commitResults.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1)
	}

	// simulate losing the worker's state, including every cached conversation.
	const findingsBeforePublication = await db
		.select()
		.from(inspectionFindings)
		.where(eq(inspectionFindings.topicId, topicId))
	expect(findingsBeforePublication).toHaveLength(0)
	const recovered = await readInspectionProgress(inspectionId, topicId)
	expect(recovered?.pass.findings).toHaveLength(23)
	// check that raw database values hide source and guidance.
	const [encrypted] = await db
		.select({ value: sql<string>`${inspectionReportedFindings.payload}::text` })
		.from(inspectionReportedFindings)
		.where(eq(inspectionReportedFindings.inspectionId, inspectionId))
	expect(encrypted?.value).not.toContain("pagination")

	// publish once under contention without recovering a checkpoint.
	const publish = (): ReturnType<typeof publishRecoveredInspection> =>
		publishRecoveredInspection({
			inspectionId,
			gaps: [{ reason: "reader", items: ["unread.ts"] }],
			withoutComparison: true,
		})
	expect(await Promise.all([publish(), publish()])).toEqual(["published", "published"])
	expect(unavailable).not.toHaveBeenCalled()
	// verify the winner’s spend and per-reason metric together.
	const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
	expect(inspectionRow?.status).toBe("succeeded")
	expect(Number(inspectionRow?.cost)).toBe(23)
	expect(inspectionRow?.reportCard).toBeNull()
	expect(inspectionRow?.emailState).toBe("waiting")
	expect(inspectionRow?.recoveryMetrics?.partial_reader).toBe(1)

	// compare every distinct reported fingerprint to the published set.
	const published = await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))
	expect(published.map((item) => item.fingerprint).sort()).toEqual(
		recovered?.pass.findings.map((item) => item.fingerprint).sort() ?? [],
	)
	await verifyFullRerun(options, kind)
}

async function verifyFullRerun(options: StoredCheckpointOptions, kind: InspectionKind): Promise<void> {
	const {
		topicId,
		charge: { ownerId },
	} = options
	const rerunInspectionId = crypto.randomUUID()
	await db.insert(inspections).values({
		id: rerunInspectionId,
		topicId,
		ownerId,
		inspectionKind: kind,
		githubOwner: "sample",
		repositoryVisibility: "public",
		commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
		trigger: "manual",
		progressRevision: 0,
		readMode: "full",
	})
	spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
	const writer = createStoredCheckpointStore({
		...options,
		charge: { ...options.charge, inspectionId: rerunInspectionId },
		heartbeat: () => {},
	})
	const inherited = await writer.read()
	expect(inherited?.pass.findings).toHaveLength(23)
	if (!inherited) {
		throw new Error("Missing cursor")
	}

	// Charge only four new dollars against the remaining allowance.
	expect(inherited.pass.spentDollars).toBe(23)
	await writer.write({ ...inherited, pass: { ...inherited.pass, spentDollars: 27, step: 24 } }, 4)
	await writer.flush?.()
	const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, rerunInspectionId))
	expect(inspectionRow?.inheritedCents).toBe(2300)
	expect(Number(inspectionRow?.cost)).toBe(4)

	// Cascades prevent a late worker from resurrecting protected evidence.
	await db.delete(topics).where(eq(topics.id, topicId))
	expect(await db.select().from(inspectionSteps).where(eq(inspectionSteps.topicId, topicId))).toHaveLength(0)
	expect(
		await db.select().from(inspectionReportedFindings).where(eq(inspectionReportedFindings.topicId, topicId)),
	).toHaveLength(0)
	await expect(writer.write(inherited, 1)).rejects.toThrow()
}

for (const kind of inspectionKinds) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`${kind} preserves accepted issues and single charges with simultaneous five percent faults`,
		async () => {
			await withInspectionFixture(kind, async (options) => {
				// use a repeatable stream of draws for each kind.
				const metrics: Record<string, number> = {}
				let seed = 11
				const random = (): number => {
					seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
					return seed / 4294967296
				}
				// Speed up retries without bypassing their probability checks.
				spyOn(Bun, "sleep").mockResolvedValue(undefined)
				const rates = { model: 0.05, storage: 0.05, postgres: 0.05 }
				await inspectionAttempt.run({ durable: true, deadline: Infinity, metrics, rates, random }, () =>
					verifyRecoveryWithoutCheckpoint(options, kind),
				)
				for (const boundary of Object.keys(rates)) {
					expect(metrics[`${boundary}Retries`]).toBeGreaterThan(0)
				}
			})
		},
		60000,
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"Full imports only the matching December 16 Performance checkpoint at 215ebd3",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// reproduce the legacy run and its encrypted, unversioned object.
			const inspectionId = options.charge.inspectionId
			await db
				.update(inspections)
				.set({ status: "failed", failureReason: "error", progressRevision: null, cost: "32.07" })
				.where(eq(inspections.id, inspectionId))
			// start a new Full read at the same pin.
			const fresh = await startFullInspection(options)
			// An incremental quote cannot inherit the full read's scope or spend.
			const currentInspection = eq(inspections.id, fresh.charge.inspectionId)
			await db.update(inspections).set({ readMode: "incremental" }).where(currentInspection)
			expect(await findInspectionResumeSource(fresh)).toBeNull()
			await db.update(inspections).set({ readMode: "full" }).where(currentInspection)
			// restore the last pre-change conversation.
			const legacy = { ...toInspectionCheckpointFixture("performance", 287), inspectionId }
			legacy.pass.spentDollars = 32.07
			const encode = (value: unknown): Uint8Array =>
				encryptPrivateBytes(new TextEncoder().encode(JSON.stringify(value)))
			spyOn(store, "attachmentExists").mockResolvedValue(true)
			const load = spyOn(store, "getAttachmentBytes").mockResolvedValue(encode(legacy))
			spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
			// reject mismatched identities, module sets, prior endings and credentials.
			for (const mismatch of [
				{ inspectionKind: "security" as const },
				{ topicId: crypto.randomUUID() },
				{ commitSha: "wrong" },
				{ modulePaths: ["other/"] },
			]) {
				expect(await findInspectionResumeSource({ ...fresh, ...mismatch })).toBeNull()
			}
			for (const fields of [
				{ isPassStoppedAtBudget: true },
				{ failureReason: "stopped" as const },
				{ status: "succeeded" as const },
				{ credentialVersion: 2 },
			]) {
				await db.update(inspections).set(fields).where(eq(inspections.id, inspectionId))
				expect(await findInspectionResumeSource(fresh)).toBeNull()
				await db
					.update(inspections)
					.set({ isPassStoppedAtBudget: false, failureReason: "error", status: "failed", credentialVersion: null })
					.where(eq(inspections.id, inspectionId))
			}
			// reject an anonymous or foreign object even under the correct key.
			for (const inspectionId of [undefined, crypto.randomUUID()]) {
				load.mockResolvedValue(encode({ ...legacy, inspectionId }))
				expect(await createStoredCheckpointStore(fresh).read()).toBeNull()
			}
			// resume the exact step without billing it a second time.
			load.mockResolvedValue(encode(legacy))
			const writer = createStoredCheckpointStore(fresh)
			const checkpoint = await writer.read()
			await writer.flush?.()
			expect(checkpoint?.pass.step).toBe(287)
			expect(checkpoint?.pass.spentDollars).toBe(32.07)
			expect(checkpoint?.pass.findings.length).toBeGreaterThan(0)
			// compare inherited Budget with actual spend.
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, fresh.charge.inspectionId))
			expect(inspectionRow?.resumedFrom).toBe(inspectionId)
			expect(inspectionRow?.inheritedCents).toBe(3207)
			expect(Number(inspectionRow?.cost)).toBe(0)
		})
	},
	30000,
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a 90 second Postgres outage after a finder response drains without a second model call",
	async () => {
		await withInspectionFixture("quality", async (options) => {
			// Advance only the retry clock while the database boundary is completely unavailable.
			const inspectionId = options.charge.inspectionId
			const writer = createStoredCheckpointStore({ ...options, heartbeat: () => {} })
			spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
			await writer.write(toInspectionCheckpointFixture("quality", 1), 1)
			// Hold every Postgres operation offline for ninety virtual seconds.
			const outageStartedAtMs = Date.now()
			let nowMs = outageStartedAtMs
			spyOn(Date, "now").mockImplementation(() => nowMs)
			spyOn(Bun, "sleep").mockImplementation(async (delayMs) => {
				nowMs += Number(delayMs)
			})
			// restore the database in the middle of the final drain.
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
			// require all accepted work and charges to survive the outage.
			expect(nowMs - outageStartedAtMs).toBeGreaterThanOrEqual(90_000)
			expect(metrics.postgresRetries).toBeGreaterThan(5)
			expect((await readInspectionProgress(inspectionId, options.topicId))?.pass.findings).toHaveLength(2)
			expect(await publishRecoveredInspection({ inspectionId, withoutComparison: true })).toBe("published")
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(2)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"ten minutes of failed object storage cannot delay durable acceptance or publication",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Drive a ten-minute outage with a simulated clock.
			const inspectionId = options.charge.inspectionId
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
			// keep taking paid turns while all checkpoint uploads fail, then publish from private Postgres.
			await inspectionAttempt.run(
				{ metrics, rates, durable: true, deadline: outageStartedAtMs + 900_000 },
				async () => {
					const writer = createStoredCheckpointStore({ ...options, heartbeat: () => {} })
					for (let step = 1; step <= 12; step++) {
						await writer.write(toInspectionCheckpointFixture("performance", step), 1)
						await writer.flush?.()
					}
					expect(await publishRecoveredInspection({ inspectionId, withoutComparison: true })).toBe("published")
				},
			)
			// check both cache failures and successful publication.
			expect(nowMs - outageStartedAtMs).toBeGreaterThanOrEqual(600_000)
			expect(send).toHaveBeenCalled()
			expect(metrics.checkpointFailures).toBeGreaterThan(5)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(12)
			expect(
				await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, options.topicId)),
			).toHaveLength(12)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"only a superseded successful checkpoint is queued for deletion",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// flush two accepted revisions without contacting object storage
			const upload = spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
			const checkpoints = createStoredCheckpointStore({ ...options, heartbeat: () => {} })
			await checkpoints.write(toInspectionCheckpointFixture("performance", 1), 1)
			await checkpoints.write(toInspectionCheckpointFixture("performance", 2), 1)
			await checkpoints.flush?.()
			// keep only the newest checkpoint reachable
			const [firstKey, lastKey] = upload.mock.calls.map(([key]) => key)
			if (!firstKey || !lastKey) {
				throw new Error("Expected both checkpoint uploads")
			}
			expect(lastKey).not.toBe(firstKey)
			// verify that only the superseded revision is queued for deletion
			const keys = await db.select({ key: pendingObjectDeletions.objectKey }).from(pendingObjectDeletions)
			expect(keys.map(({ key }) => key)).toContain(firstKey)
			expect(keys.map(({ key }) => key)).not.toContain(lastKey)

			// Resume from a stale pin with the latest matching upload and no changed findings.
			const uploadedCheckpoint = upload.mock.calls[1]?.[1]
			if (!uploadedCheckpoint) {
				throw new Error("Missing checkpoint")
			}
			// resume from the database revision despite an older pin
			spyOn(store, "getAttachmentBytes").mockResolvedValue(uploadedCheckpoint)
			const resumed = createStoredCheckpointStore({ ...options, progressRevision: 0, heartbeat: () => {} })
			const resumedCheckpoint = await resumed.read()
			if (!resumedCheckpoint) {
				throw new Error("Missing saved cursor")
			}
			// Save a cursor change only and verify pruning starts at the restored revision.
			await resumed.write(resumedCheckpoint, 0)
			await resumed.flush?.()
			const deleted = await db
				.select()
				.from(pendingObjectDeletions)
				.where(eq(pendingObjectDeletions.objectKey, lastKey))
			// check that unchanged reports retain their committed revisions
			const reportedInspectionFindings = await db
				.select({ revision: inspectionReportedFindings.revision })
				.from(inspectionReportedFindings)
				.where(eq(inspectionReportedFindings.inspectionId, options.charge.inspectionId))
			expect({
				deleted: deleted.length,
				revisions: reportedInspectionFindings.map((storedFinding) => storedFinding.revision).sort(),
			}).toEqual({
				deleted: 1,
				revisions: [1, 2],
			})
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"restored progress advances from the newest revision and consumes each outage wait once",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Advance beyond the worker's initial pin and pause on the second revision.
			const inspectionId = options.charge.inspectionId
			const first = toInspectionCheckpointFixture("performance", 1)
			const second = toInspectionCheckpointFixture("performance", 2)
			const nowMs = Date.now()
			second.pass.outagePausedAt = nowMs - 60000
			second.pass.passDeadlineAt = nowMs - 10000
			await commitInspectionProgress({ options, checkpoint: first, previous: 0, dollars: 1 })
			await commitInspectionProgress({ options, checkpoint: second, previous: 1, dollars: 1 })
			// Resume using a stale pin after the pause and a lost checkpoint.
			spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("lost"))
			spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
			const restored = createStoredCheckpointStore({ ...options, progressRevision: 1, heartbeat: () => {} })
			const checkpoint = await restored.read()
			if (!checkpoint) {
				throw new Error("Missing progress")
			}
			// advance from the saved revision and retain the adjusted deadline
			expect(checkpoint.revision).toBe(2)
			await restored.write(checkpoint, 0)
			await restored.flush?.()
			// A subsequent save must not count the same pause a second time.
			const savedProgress = await readInspectionProgress(inspectionId, options.topicId)
			expect(savedProgress?.revision).toBe(3)
			expect(savedProgress?.pass.passDeadlineAt).toBeGreaterThanOrEqual(nowMs + 50000)
			expect(savedProgress?.pass.outagePausedAt).toBeUndefined()
			expect((await restored.read())?.pass.passDeadlineAt).toBe(savedProgress?.pass.passDeadlineAt)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("a legacy partial ending preserves Full retry eligibility", async () => {
	await withInspectionFixture("performance", async (options) => {
		const inspectionId = options.charge.inspectionId
		const partial = toInspectionCheckpointFixture("performance", 3)
		partial.pass.ending = { status: "partial", riskPlaces: [] }
		spyOn(store, "uploadAttachment").mockResolvedValue(undefined)
		// Finish a legacy error-partial pass before the worker fails.
		await db.update(inspections).set({ progressRevision: null }).where(eq(inspections.id, inspectionId))
		await createStoredCheckpointStore({ ...options, progressRevision: null }).write(partial, 0)
		await db
			.update(inspections)
			.set({ status: "failed", failureReason: "error" })
			.where(eq(inspections.id, inspectionId))
		// verify the error ending still permits a Full retry.
		expect((await findInspectionResumeSource(await startFullInspection(options)))?.id).toBe(inspectionId)
	})
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"an exhausted legacy upload never bills the same checkpoint twice",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Recreate the old checkpoint writer after its first upload fails.
			const legacy = { ...options, progressRevision: null }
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
			await write()
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, options.charge.inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(3)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a committed tool turn survives a crash before its object upload",
	async () => {
		await withInspectionFixture("performance", async (options) => {
			// Commit active context and its debit before any cache write.
			const checkpoint = toInspectionCheckpointFixture("performance", 1)
			checkpoint.pass.messages = [
				{ role: "user", content: "active subject" },
				{ role: "assistant", content: "tool request" },
				{ role: "user", content: "completed tool output" },
			]
			await commitInspectionProgress({ options, previous: 0, checkpoint, dollars: 1 })
			spyOn(store, "getAttachmentBytes").mockRejectedValue(new Error("missing checkpoint"))
			// Restore the next turn from the same revision that owns the charge.
			const resumed = createStoredCheckpointStore({ ...options, progressRevision: 1, heartbeat: () => {} })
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
