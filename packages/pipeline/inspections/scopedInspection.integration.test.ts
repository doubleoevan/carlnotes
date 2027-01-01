import { expect, spyOn, test } from "bun:test"
import { toInspectionReservationCents } from "@carlnotes/contracts/inspections"
import { db } from "@carlnotes/db"
import { InspectionLimitError, InspectionPassClosed } from "@carlnotes/db/inspectionDispatchLimits"
import * as execution from "@carlnotes/db/inspectionExecution"
import { saveInspectionAttempt } from "@carlnotes/db/inspectionModelCalls"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { customerGrant } from "@carlnotes/models/inspectionGrantTestFixtures"
import * as reservations from "@carlnotes/models/spendReservations"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq } from "drizzle-orm"
import * as temporal from "../temporalClient"
import { UNADMITTED_FINDING_BUDGET_CENTS } from "./dispatchInspection"
import { findInspectionFindings } from "./findInspectionFindings"
import { saveInspectionCommitPages } from "./inspectionCommitPages"
import { chargeInspection } from "./inspectionCost"
import { commitInspectionProgress, readInspectionProgress } from "./inspectionProgress"
import { notifyInspectionEnding, publishRecoveredInspection } from "./inspectionPublication"
import { pinInspectionRead } from "./inspectionReadBinding"
import { isIsolatedInspectionDatabase, toInspectionCheckpointFixture } from "./inspectionRecoveryFixtures"
import {
	paidInspectionModelAttempt,
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	startFullInspection,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"
import { findInspectionResumeSource } from "./inspectionResumeSource"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import { loadPinnedInspection } from "./pinnedInspection"
import { EMPTY_ARCHITECTURE } from "./readInspectionArchitecture"
import { restartInspection } from "./restartInspection"
import { readTestSource } from "./sourceReadTestFixtures"
import { stopTopicInspection } from "./stopInspection"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"a lost Stop signal still blocks new calls and publishes the accepted finding once",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Simulate a finder reply arriving after Stop.
			const inspectionId = checkpointOptions.charge.inspectionId
			const inspectionFilter = eq(inspections.id, inspectionId)
			const original = await loadPinnedInspection(inspectionId)
			expect(original.findingBudgetCents).toBeNull()
			await db.update(inspections).set({ stage: "finding", findingBudgetCents: 750 }).where(inspectionFilter)
			const pinnedInspection = await loadPinnedInspection(inspectionId)
			await saveInspectionCommitPages(pinnedInspection, {
				snapshotFiles: new Map([["src/work1.ts", "function load(){}\nreturn []"]]),
				treeEntries: [{ path: "src/work1.ts", size: 28 }],
			})
			// Verify an accepted request survives signal loss and a duplicate press.
			spyOn(temporal, "getClient").mockRejectedValue(new Error("offline"))
			expect(await stopTopicInspection(checkpointOptions.topicId)).toEqual({ status: "stopped" })
			expect(await stopTopicInspection(checkpointOptions.topicId)).toEqual({ status: "stopped" })
			await expect(
				saveInspectionAttempt(pendingInspectionModelAttempt(inspectionId, "platform", 2), 100),
			).rejects.toBeInstanceOf(InspectionPassClosed)
			// Simulate the last in-flight answer and an unavailable title provider.
			const checkpoint = toInspectionCheckpointFixture("performance", 1)
			checkpoint.pass.ending = { status: "partial", riskPlaces: [] }
			checkpoint.pass.readRanges = [{ path: "src/work1.ts", start: 1, end: 2 }]
			checkpoint.pass.usage.policyVersion = 1
			checkpoint.pass.unfinishedSubjects = ["aiCalls"]
			await commitInspectionProgress({ options: checkpointOptions, previous: 0, checkpoint, dollars: 1 })
			expect(await stopTopicInspection(checkpointOptions.topicId)).toEqual({ status: "idle" })
			expect(
				await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, checkpointOptions.topicId)),
			).toHaveLength(0)
			// Compare under contention. Only the committed ranges and unique fingerprint count.
			const publishReport = (): ReturnType<typeof publishRecoveredInspection> =>
				publishRecoveredInspection({ inspectionId: inspectionId })
			expect(await Promise.all([publishReport(), publishReport()])).toEqual(["published", "published"])
			// Check the durable report after both attempts return.
			const [publishedInspection] = await db.select().from(inspections).where(inspectionFilter)
			expect(publishedInspection?.reportGaps).toContainEqual({ reason: "stopped" })
			expect(publishedInspection?.status).toBe("succeeded")
			expect(publishedInspection?.findingCounts?.newCount).toBe(1)
			expect(publishedInspection?.inspectedLineCount).toBe(2)
			expect(publishedInspection?.reportCard).toMatchObject({ isPartial: true, coverageLabel: expect.any(String) })
			// Read the published title from the public table.
			const [inspectionFinding] = await db
				.select()
				.from(inspectionFindings)
				.where(eq(inspectionFindings.topicId, checkpointOptions.topicId))
			expect(inspectionFinding?.title).toBeTruthy()
			expect(inspectionFinding?.title).not.toEqual(inspectionFinding?.mechanism)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"carried money leaves the new limit whole and a final turn cannot borrow finishing funds",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Allow exactly seven dollars beside a carried $23, and claim a four dollar invoice twice.
			const inspectionId = checkpointOptions.charge.inspectionId
			await db
				.update(inspections)
				.set({ stage: "finding", findingBudgetCents: 700, inheritedCents: 2300 })
				.where(eq(inspections.id, inspectionId))
			// Replay a successful receipt after a lost acknowledgement.
			const modelAttempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
			await saveInspectionAttempt(modelAttempt, 700)
			const settledAttempt = { ...paidInspectionModelAttempt(modelAttempt, crypto.randomUUID()), costDollars: 4 }
			await saveInspectionAttempt(settledAttempt)
			await saveInspectionAttempt(settledAttempt)
			// Reject an additional cent beyond the ceiling.
			await expect(
				saveInspectionAttempt(pendingInspectionModelAttempt(inspectionId, "platform", 2), 301),
			).rejects.toBeInstanceOf(InspectionPassClosed)
			await saveInspectionAttempt(pendingInspectionModelAttempt(inspectionId, "platform", 2), 300)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(Number(inspectionRow?.cost)).toBe(4)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"carried money leaves the hold on the owner's own key whole too",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, ownerId } }) => {
			// hold $5 on the owner's key beside a carried $23, with more than that left in the finding limit
			spyOn(execution, "inspectionGrant").mockResolvedValue({ ...customerGrant, ownerId })
			await db
				.update(inspections)
				.set({
					stage: "finding",
					inspectionPayer: "customer",
					customerHoldCents: 500,
					findingBudgetCents: 700,
					inheritedCents: 2300,
				})
				.where(eq(inspections.id, inspectionId))
			// settle $4, then admit the last dollar of the hold and not a cent more
			const modelAttempt = pendingInspectionModelAttempt(inspectionId, "customer", 1)
			await saveInspectionAttempt(modelAttempt, 400)
			await saveInspectionAttempt({ ...paidInspectionModelAttempt(modelAttempt), costDollars: 4 })
			const lastAttempt = pendingInspectionModelAttempt(inspectionId, "customer", 2)
			await expect(saveInspectionAttempt(lastAttempt, 101)).rejects.toBeInstanceOf(InspectionLimitError)
			await saveInspectionAttempt(lastAttempt, 100)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a new model must never import a different model's unfinished pass",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			const inspectionId = checkpointOptions.charge.inspectionId
			await db
				.update(inspections)
				.set({ status: "failed", readAlias: "old", findingBudgetCents: 3000 })
				.where(eq(inspections.id, inspectionId))
			// Reuse only work that matches the model identity from the confirmed quote.
			const nextInspection = await startFullInspection(checkpointOptions)
			const nextInspectionFilter = eq(inspections.id, nextInspection.charge.inspectionId)
			await db.update(inspections).set({ readAlias: "new", findingBudgetCents: 3000 }).where(nextInspectionFilter)
			expect(await findInspectionResumeSource(nextInspection)).toBeNull()
			await db.update(inspections).set({ readAlias: "old" }).where(nextInspectionFilter)
			expect((await findInspectionResumeSource(nextInspection))?.id).toBe(inspectionId)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"own-key progress and finishing work renew only the recording hold on the platform",
	async () => {
		await withInspectionFixture("quality", async (checkpointOptions) => {
			const inspectionId = checkpointOptions.charge.inspectionId
			const replaceReservation = spyOn(reservations, "replaceUserSpendReservation").mockResolvedValue()
			const inspectionCharge = { ...checkpointOptions.charge, reservedCents: 18369 }
			// Pin the customer share separately.
			await db
				.update(inspections)
				.set({ stage: "finding", inspectionPayer: "customer", customerHoldCents: 16869 })
				.where(eq(inspections.id, inspectionId))
			// Check both the cursor commit and an auxiliary step.
			const checkpoint = toInspectionCheckpointFixture("quality", 1)
			await commitInspectionProgress({
				options: { ...checkpointOptions, charge: inspectionCharge },
				previous: 0,
				checkpoint,
				dollars: 1,
			})
			await chargeInspection({ ...inspectionCharge, stepKey: "findingTitles", dollars: 0.3 })
			expect(replaceReservation.mock.calls.map(([reservation]) => reservation.maxDollars)).toEqual([15, 15])
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a settled two-times guard publishes the accepted issue and every unread subject",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			const inspectionId = checkpointOptions.charge.inspectionId
			const reservedCents = toInspectionReservationCents("performance", 500)
			const inspectionFilter = eq(inspections.id, inspectionId)
			// Bind the finder to the confirmed quote.
			await db
				.update(inspections)
				.set({ stage: "finding", readEstimateCents: 500, findingBudgetCents: 1000 })
				.where(inspectionFilter)
			// Recover a finder with a settled last turn missing from its cursor.
			const snapshotFiles = new Map([["src/work1.ts", "function load(){return db.query('select * from books')}"]])
			const treeEntries = [{ path: "src/work1.ts", size: 55 }]
			await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), {
				snapshotFiles: snapshotFiles,
				treeEntries,
			})
			const checkpoint = toInspectionCheckpointFixture("performance", 1)
			checkpoint.pass.subjectIndex = 0
			checkpoint.architecture = {
				read: EMPTY_ARCHITECTURE,
				sharedLimitDollars: 15,
				dollars: 0,
				isArchitectureIncomplete: false,
			}
			// Use the existing cursor and prohibit a further request at the ceiling.
			const findInspectionFindingsResult = await inspectionAttempt.run(
				{ durable: true, metrics: {}, rates: {}, deadline: Infinity },
				() =>
					findInspectionFindings({
						inspectionKind: "performance",
						readerVersion: 2,
						scopedReads: true,
						findingBudgetCents: 1000,
						chargedDollars: 10,
						reservedCents,
						snapshotFiles: snapshotFiles,
						repository: PRIVATE_REPOSITORY,
						sourceRead: readTestSource(snapshotFiles),
						treeEntries,
						context: { releases: [], pages: [], costDollars: 0 },
						modulePaths: null,
						checkpointStore: {
							read: async () => checkpoint,
							write: async (nextCheckpoint) => {
								Object.assign(checkpoint, nextCheckpoint)
							},
						},
					}),
			)
			expect(findInspectionFindingsResult.passEnding).toBe("stoppedAtBudget")
			expect(checkpoint.pass.unfinishedSubjects).toEqual(["databaseQueries", "hotPathIo", "memoryAndAllocation"])
			// Publish the private page and verify the funded ending did not consume recording money.
			await commitInspectionProgress({ options: checkpointOptions, previous: 0, checkpoint, dollars: 10 })
			expect(await publishRecoveredInspection({ inspectionId: inspectionId })).toBe("published")
			// Check the partial report under the production schema.
			const [inspectionRow] = await db.select().from(inspections).where(inspectionFilter)
			expect(inspectionRow?.findingCounts?.newCount).toBe(1)
			expect(inspectionRow?.isPassStoppedAtBudget).toBe(true)
			expect(inspectionRow?.reportGaps).toContainEqual({ reason: "budget" })
			expect(inspectionRow?.reportCard).toMatchObject({ isPartial: true, coverageLabel: expect.any(String) })
			expect(reservedCents - 100 * Number(inspectionRow?.cost)).toBe(3000)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"Stop before any cursor reports no lines and intentional gaps stay quiet",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			const inspectionId = checkpointOptions.charge.inspectionId
			const inspectionFilter = eq(inspections.id, inspectionId)
			// Stop before the first delivered page.
			await db
				.update(inspections)
				.set({ stage: "finding", stopRequestedAt: new Date(), findingBudgetCents: 750 })
				.where(inspectionFilter)
			await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), {
				snapshotFiles: new Map([["work.ts", "a\nb"]]),
				treeEntries: [{ path: "work.ts", size: 3 }],
			})
			expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
			const [publishedInspection] = await db.select().from(inspections).where(inspectionFilter)
			expect(publishedInspection?.inspectedLineCount).toBe(0)
			// Ignore only expected limits.
			const terminalAlert = spyOn(monitoring, "captureInspectionEnding").mockImplementation(() => {})
			for (const endingReason of ["stopped", "budget"] as const) {
				await db
					.update(inspections)
					.set({ reportGaps: [{ reason: endingReason }, { reason: "subject", items: ["aiCalls"] }] })
					.where(inspectionFilter)
				// Verify neither intentional ending claims the terminal alert.
				await notifyInspectionEnding(inspectionId)
				expect(terminalAlert).not.toHaveBeenCalled()
			}
			// Preserve independent errors in the same report.
			await db
				.update(inspections)
				.set({ reportGaps: [{ reason: "stopped" }, { reason: "subject" }, { reason: "provider" }] })
				.where(inspectionFilter)
			await notifyInspectionEnding(inspectionId)
			expect(terminalAlert).toHaveBeenCalledWith(expect.objectContaining({ reason: "provider" }))
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"creation pins its model before a paid step and restores indexed private paths",
	async () => {
		await withInspectionFixture("quality", async (checkpointOptions) => {
			const inspectionId = checkpointOptions.charge.inspectionId
			const inspectionFilter = eq(inspections.id, inspectionId)
			await db
				.update(inspections)
				.set({ stage: "finding", trigger: "creation", findingBudgetCents: 750 })
				.where(inspectionFilter)
			// Reject a second binding under the same Inspection.
			const pinnedInspection = await loadPinnedInspection(inspectionId)
			const readDecision = { mode: "full" as const }
			await pinInspectionRead(pinnedInspection, { aiModelAlias: "first", decision: readDecision })
			await expect(
				pinInspectionRead(pinnedInspection, { aiModelAlias: "other", decision: readDecision }),
			).rejects.toThrow("estimate changed")
			// Use different orderings of the same files.
			const checkpoint = toInspectionCheckpointFixture("quality", 1)
			const scopePaths = ["src/z.ts", "src/a.ts"]
			checkpoint.pass.scopePathsBySubject = { cleanup: scopePaths, structure: [...scopePaths].reverse() }
			checkpoint.pass.readRanges = [{ path: "src/a.ts", start: 1, end: 3 }]
			checkpoint.pass.coveredPaths = scopePaths
			checkpoint.pass.subjectReads = { cleanup: scopePaths }
			// Round-trip the cursor after a second write.
			for (const previousRevision of [0, 1]) {
				await commitInspectionProgress({
					options: checkpointOptions,
					previous: previousRevision,
					checkpoint,
					dollars: 0,
				})
				expect((await readInspectionProgress(inspectionId, checkpointOptions.topicId))?.pass).toMatchObject({
					scopePathsBySubject: checkpoint.pass.scopePathsBySubject,
					readRanges: checkpoint.pass.readRanges,
					coveredPaths: scopePaths,
					subjectReads: { cleanup: scopePaths },
				})
			}
			// Resume an interrupted creation at the same commit.
			await db.update(inspections).set({ status: "failed" }).where(inspectionFilter)
			const nextInspection = await startFullInspection(checkpointOptions)
			await db
				.update(inspections)
				.set({ readAlias: "first", findingBudgetCents: 750 })
				.where(eq(inspections.id, nextInspection.charge.inspectionId))
			// Verify reuse under the original model.
			expect((await findInspectionResumeSource(nextInspection))?.id).toBe(inspectionId)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a missing admission never becomes a legacy reservation on restart",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			const { inspectionId, ownerId } = checkpointOptions.charge
			const restartInput = {
				inspectionId,
				ownerId,
				inspectionKind: "performance" as const,
				stage: "finding" as const,
				cost: "0",
			}
			expect(await restartInspection({ ...restartInput, findingBudgetCents: UNADMITTED_FINDING_BUDGET_CENTS })).toBe(
				"rejected",
			)
			await db
				.update(inspections)
				.set({ stage: "finding", findingBudgetCents: 750 })
				.where(eq(inspections.id, inspectionId))
			// Keep the original funded scope even when the monthly balance falls.
			spyOn(reservations, "loadUnreservedBudgetCents").mockResolvedValue(3001)
			spyOn(reservations, "reserveWholeUserSpend").mockResolvedValue("reserved")
			spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
			expect(await restartInspection({ ...restartInput, findingBudgetCents: 750 })).toBe("restarted")
			// Retain the authorized amount when nothing is left in the monthly Budget.
			spyOn(reservations, "loadUnreservedBudgetCents").mockResolvedValue(0)
			expect(await restartInspection({ ...restartInput, findingBudgetCents: 750 })).toBe("restarted")
			const [renewedInspection] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(renewedInspection?.findingBudgetCents).toBe(750)
			await db.update(inspections).set({ findingBudgetCents: 0 }).where(eq(inspections.id, inspectionId))
			expect(await restartInspection({ ...restartInput, findingBudgetCents: 0 })).toBe("restarted")
			await expect(
				saveInspectionAttempt(pendingInspectionModelAttempt(inspectionId, "platform", 1), 50),
			).rejects.toBeInstanceOf(InspectionPassClosed)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)("a lost reservation reply cannot cross Stop", async () => {
	await withInspectionFixture("performance", async (checkpointOptions) => {
		// Replay a reservation that committed before Stop arrived.
		const inspectionId = checkpointOptions.charge.inspectionId
		const inspectionFilter = eq(inspections.id, inspectionId)
		const pendingAttempt = pendingInspectionModelAttempt(inspectionId, "platform", 1)
		await db.update(inspections).set({ stage: "finding", findingBudgetCents: 750 }).where(inspectionFilter)
		await saveInspectionAttempt(pendingAttempt, 100)
		await saveInspectionAttempt(pendingAttempt, 100)
		// Recheck the fence on the same attempt id.
		await db.update(inspections).set({ stopRequestedAt: new Date() }).where(inspectionFilter)
		await expect(saveInspectionAttempt(pendingAttempt, 100)).rejects.toBeInstanceOf(InspectionPassClosed)
		// Honor an explicit closure even on a mixed-version row without a price.
		await db.update(inspections).set({ findingBudgetCents: null }).where(inspectionFilter)
		await expect(saveInspectionAttempt(pendingAttempt, 100)).rejects.toBeInstanceOf(InspectionPassClosed)
	})
})

test.skipIf(!isIsolatedInspectionDatabase)(
	"a legacy cursor contributes covered lines without claiming the entire repository",
	async () => {
		await withInspectionFixture("performance", async (checkpointOptions) => {
			// Resume a cursor that recorded file coverage before individual ranges existed.
			const inspectionId = checkpointOptions.charge.inspectionId
			const inspectionFilter = eq(inspections.id, inspectionId)
			await db
				.update(inspections)
				.set({ stage: "finding", findingBudgetCents: 750, stopRequestedAt: new Date() })
				.where(inspectionFilter)
			await saveInspectionCommitPages(await loadPinnedInspection(inspectionId), {
				snapshotFiles: new Map([
					["src/work1.ts", "load()\nreturn []"],
					["other.ts", "unread"],
				]),
				treeEntries: [
					{ path: "src/work1.ts", size: 16 },
					{ path: "other.ts", size: 6 },
				],
			})
			const checkpoint = toInspectionCheckpointFixture("performance", 1)
			checkpoint.pass.coveredPaths = ["src/work1.ts"]
			await commitInspectionProgress({ options: checkpointOptions, previous: 0, checkpoint, dollars: 1 })
			expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
			const [publishedInspection] = await db.select().from(inspections).where(inspectionFilter)
			expect(publishedInspection?.inspectedLineCount).toBe(2)
		})
	},
)
