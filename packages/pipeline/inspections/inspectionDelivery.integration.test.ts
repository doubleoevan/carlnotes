import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as inspectionPlan from "@carlnotes/db/inspectionPlan"
import { inspectionConnections, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionModelCalls, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { customerGrant } from "@carlnotes/models/inspectionGrantTestFixtures"
import { eq } from "drizzle-orm"
import * as temporal from "../temporalClient"
import { loadInspectionMediaBilledUserId } from "./inspectionMediaAccess"
import { retryPausedProvider, verifyPausedProvider } from "./inspectionProviderRecovery"
import { recoverInterruptedInspection } from "./inspectionPublication"
import { isIsolatedInspectionDatabase } from "./inspectionRecoveryFixtures"
import {
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
	withInspectionFixture,
} from "./inspectionRecoveryTestFixtures"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"retry an outage without transferring the payer or publishing a snapshot alone",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId }, topicId }) => {
			const startRecording = spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
			await retryPausedProvider(inspectionId, 30000)
			expect(await loadInspectionMediaBilledUserId(inspectionId)).toBe(ownerId)
			expect(await recoverInterruptedInspection(inspectionId, "error")).toBe(false)
			// Losing the grant must prevent further access to the recording.
			await db
				.update(inspectionRepositories)
				.set({ repositoryVisibility: "private" })
				.where(eq(inspectionRepositories.topicId, topicId))
			expect(await loadInspectionMediaBilledUserId(inspectionId)).toBeUndefined()
			expect(startRecording).not.toHaveBeenCalled()
			// Leave a zero-work interruption to the failure handler.
			const [inspectionRow] = await db
				.select({ status: inspections.status })
				.from(inspections)
				.where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.status).toBe("running")
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a durable provider pause resumes only after the last charge settles",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { inspectionId, billedUserId: ownerId }, topicId }) => {
			// Keep the original payer, model and spending grant through the outage.
			const grant = { ...customerGrant, ownerId }
			spyOn(inspectionPlan, "hasInspectionPlan").mockResolvedValue(true)
			spyOn(inspectionBillingPin, "loadInspectionPayer").mockResolvedValue("customer")
			const recheck = spyOn(inspectionBillingPin, "customerInspectionGrant").mockResolvedValue(grant)
			await db.insert(inspectionConnections).values({
				ownerId,
				version: grant.version,
				provider: grant.credential.provider,
				stale: false,
				checkedAt: new Date(),
				monthlyLimitCents: grant.monthlyLimitCents,
			})
			// Hold the pending receipt against a durable run.
			await db
				.update(inspections)
				.set({
					inspectionPayer: "customer",
					provider: grant.credential.provider,
					providerModelId: grant.modelId,
					customerHoldCents: 100,
					providerPause: "unconfirmed",
					providerPausedAt: new Date(),
				})
				.where(eq(inspections.id, inspectionId))
			const measurement = pendingInspectionModelAttempt(inspectionId, "customer", 1)
			await db
				.insert(inspectionModelCalls)
				.values({ id: measurement.id, inspectionId, measurement, startedAt: new Date(), pendingCents: 100 })
			await retryPausedProvider(inspectionId, 30000)
			expect(recheck).not.toHaveBeenCalled()
			// Require a fresh grant check after settlement and preserve the original workflow.
			await db.update(inspectionModelCalls).set({ pendingCents: 0 }).where(eq(inspectionModelCalls.id, measurement.id))
			await retryPausedProvider(inspectionId, 30000)
			expect(recheck).toHaveBeenCalledTimes(1)
			// Verify that settlement resumes this Inspection in place.
			const [run] = await db
				.select({ pause: inspections.providerPause, status: inspections.status })
				.from(inspections)
				.where(eq(inspections.id, inspectionId))
			expect(run).toEqual({ pause: null, status: "running" })
			// Refuse late recovery on a completed report with no queued episode.
			await db
				.update(inspections)
				.set({
					status: "succeeded",
					stage: "done",
					customerHoldCents: 0,
					providerPause: "rate",
					providerPausedAt: new Date(),
				})
				.where(eq(inspections.id, inspectionId))
			await verifyPausedProvider(inspectionId)
			expect(recheck).toHaveBeenCalledTimes(1)
			// Restore only the script grant without reopening the completed read.
			await db
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, revision: 0, stepKey: "report-script-pending", payload: true })
			await verifyPausedProvider(inspectionId)
			expect(recheck).toHaveBeenCalledTimes(2)
			// Confirm that only the pause changed.
			const [report] = await db
				.select({ status: inspections.status, stage: inspections.stage, pause: inspections.providerPause })
				.from(inspections)
				.where(eq(inspections.id, inspectionId))
			expect(report).toEqual({ status: "succeeded", stage: "done", pause: null })
		})
	},
)
