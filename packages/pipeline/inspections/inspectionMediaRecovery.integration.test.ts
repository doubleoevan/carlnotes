import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes } from "@carlnotes/db/schema/podcast"
import * as reservations from "@carlnotes/models/spendReservations"
import * as monitoring from "@carlnotes/server/monitoring"
import { and, eq } from "drizzle-orm"
import * as episodes from "../podcast/publishPodcastEpisode"
import { commitInspectionProgress } from "./inspectionProgress"
import {
	maintainInspectionReports,
	publishRecoveredInspection,
	recoverInterruptedInspection,
} from "./inspectionPublication"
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
import { refreshReportChapterTitlesAndRanks } from "./inspectionReportChapters"
import * as stages from "./inspectionStages"
import { inspectionChapterScope, readReportChapters } from "./planInspectionPodcastEpisode"
import * as recovery from "./recoverInspectionEvidence"
import * as mail from "./sendInspectionEmail"
import { restoreInspectionChapters } from "./writeInspectionComparison"

setUpInspectionRecoveryTests()

test.skipIf(!isIsolatedInspectionDatabase)(
	"a stale reaper cannot end live recording or release the winning workflow's email",
	async () => {
		await withInspectionFixture("quality", async (checkpointOptions) => {
			// Publish the report before recovering abandoned media.
			const inspectionId = checkpointOptions.charge.inspectionId
			await commitInspectionProgress({
				options: checkpointOptions,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("quality", 1),
				dollars: 1,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			const finish = spyOn(stages, "writeInspectionStage").mockResolvedValue(undefined)
			const send = spyOn(mail, "sendInspectionEmail").mockResolvedValue(1)
			// Preserve the live recording's hold.
			expect(await recoverInterruptedInspection(inspectionId, "error", true)).toBe(true)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.emailState).toBe("waiting")
			expect(finish).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"reaper does not steal a recording when a paused workflow already chose report-only mail",
	async () => {
		await withInspectionFixture("quality", async (checkpointOptions) => {
			const inspectionId = checkpointOptions.charge.inspectionId
			await commitInspectionProgress({
				options: checkpointOptions,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("quality", 1),
				dollars: 1,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			await db.update(inspections).set({ emailState: "report" }).where(eq(inspections.id, inspectionId))
			// Reproduce a renewal racing the media sweep.
			const finish = spyOn(stages, "writeInspectionStage").mockResolvedValue(undefined)
			spyOn(mail, "sendInspectionEmail").mockResolvedValue(1)
			await recoverInterruptedInspection(inspectionId, "error", true)
			expect(finish).not.toHaveBeenCalled()
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a missed send retries with the original episode link and deadline",
	async () => {
		await withInspectionFixture("performance", async ({ charge: { billedUserId, inspectionId }, topicId }) => {
			// Make a published episode available before the first attempt.
			const updatedAt = new Date(0)
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "done", emailState: "waiting", updatedAt })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(podcastEpisodes)
				.values({ topicId, billedUserId, inspectionId, kind: "inspection", status: "published" })
			// Fail the first delivery before marking it sent.
			const send = spyOn(mail, "sendInspectionEmail").mockRejectedValueOnce(Error("unavailable")).mockResolvedValue(1)
			spyOn(monitoring, "reportError").mockImplementation(() => {})
			// Remove the episode between attempts to verify a retry keeps its chosen link.
			const sweep = () => maintainInspectionReports(new AbortController().signal)
			await sweep()
			await db.update(podcastEpisodes).set({ status: "removed" }).where(eq(podcastEpisodes.inspectionId, inspectionId))
			// Read the link and deadline from the committed attempt.
			const readDelivery = async () =>
				(
					await db
						.select({ emailState: inspections.emailState, updatedAt: inspections.updatedAt })
						.from(inspections)
						.where(eq(inspections.id, inspectionId))
				)[0]
			expect(await readDelivery()).toEqual({ emailState: "episode", updatedAt })
			// Stop retrying after one successful send.
			await sweep()
			await sweep()
			expect(send).toHaveBeenCalledTimes(2)
			expect(await readDelivery()).toEqual({ emailState: "sent", updatedAt })
		})
	},
)

for (const stage of ["done", "recording"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`unreachable email recipients cannot starve the next batch of published reports during ${stage}`,
		async () => {
			await withInspectionFixture(
				"performance",
				async ({ charge: { billedUserId: ownerId, inspectionId }, topicId }) => {
					// Queue more deliveries than one page can hold.
					const deliveryIds = Array.from({ length: 101 }, () => crypto.randomUUID())
					await db.insert(inspections).values(
						deliveryIds.map((id, index) => ({
							id,
							topicId,
							billedUserId: ownerId,
							inspectionKind: "performance" as const,
							githubOwner: "sample",
							repositoryVisibility: "public" as const,
							commitSha: INSPECTION_FIXTURE_COMMIT_SHA,
							trigger: "manual" as const,
							status: "succeeded" as const,
							stage,
							emailState: "report" as const,
							updatedAt: new Date(Date.now() - 1000 + index),
						})),
					)
					const attempted = new Set<string>()
					spyOn(mail, "sendInspectionEmail").mockImplementation(async (id) => {
						attempted.add(id)
						throw new Error("provider unavailable")
					})
					// Verify that failed deliveries cannot starve later reports.
					spyOn(monitoring, "reportError").mockImplementation(() => {})
					await maintainInspectionReports(new AbortController().signal)
					await maintainInspectionReports(new AbortController().signal)
					expect(attempted.size).toBe(101)
					expect(attempted.has(inspectionId)).toBe(false)
				},
			)
		},
		30000,
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"retrying a committed final stage releases its hold without closing the stage again",
	async () => {
		await withInspectionFixture("quality", async ({ charge }) => {
			// Simulate a crash after the terminal write.
			const { inspectionId, reservedCents, billedUserId: ownerId } = charge
			const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			await db
				.update(inspections)
				.set({ stage: "done", status: "succeeded", stageDurationsMs: { recording: 32 } })
				.where(eq(inspections.id, inspectionId))
			await stages.writeInspectionStage({ inspectionId, reservedCents, stage: "done", isDurable: true })
			expect(release).toHaveBeenCalledWith(expect.objectContaining({ userId: ownerId }))
			// Preserve recorded durations across a retry.
			const [inspection] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspection?.stageDurationsMs).toEqual({ recording: 32 })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a recording renewed after selection survives a stale media sweep",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId } }) => {
			// Move recording forward between the sweep's read and its conditional update.
			const release = spyOn(reservations, "releaseUserSpendReservation").mockResolvedValue(undefined)
			const staleBefore = new Date(Date.now() - 60000)
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "rendering", updatedAt: new Date() })
				.where(eq(inspections.id, inspectionId))
			await stages.endFailedInspection({ inspectionId, failureReason: "reaped", staleBefore })
			// Keep the new stage and its reservation together.
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.stage).toBe("rendering")
			expect(release).not.toHaveBeenCalled()
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"a stale media close resumes after the reservation release fails",
	async () => {
		await withInspectionFixture("quality", async ({ topicId, charge: { inspectionId, billedUserId: ownerId } }) => {
			// Start from a published report whose media deadline passed after email delivery.
			const podcastEpisodeId = crypto.randomUUID()
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "recording", emailState: "sent", updatedAt: new Date(0) })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, billedUserId: ownerId, topicId, kind: "inspection" })
			// Fail the external release after the state transition.
			const release = spyOn(reservations, "releaseUserSpendReservation")
				.mockRejectedValueOnce(new Error("invalid reservation"))
				.mockResolvedValue(undefined)
			const close = spyOn(episodes, "failPodcastEpisode").mockResolvedValue(undefined)
			spyOn(monitoring, "reportError").mockImplementation(() => {})
			// The first sweep commits the stage, then loses the reservation release.
			await maintainInspectionReports(new AbortController().signal)
			const [inspectionRow] = await db.select().from(inspections).where(eq(inspections.id, inspectionId))
			expect(inspectionRow?.stage).toBe("done")
			expect(close).not.toHaveBeenCalled()
			// Resume cleanup exactly once even though the Inspection no longer looks stale.
			await maintainInspectionReports(new AbortController().signal)
			await maintainInspectionReports(new AbortController().signal)
			expect(release).toHaveBeenCalledTimes(2)
			expect(close).toHaveBeenCalledTimes(1)
			expect(close).toHaveBeenCalledWith({ podcastEpisodeId, reason: "reaped" })
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"plan a report chapter after a later read changes the last-seen Inspection",
	async () => {
		await withInspectionFixture("quality", async (checkpointOptions) => {
			// Publish a report before its recording is picked up.
			const inspectionId = checkpointOptions.charge.inspectionId
			await commitInspectionProgress({
				options: checkpointOptions,
				previous: 0,
				checkpoint: toInspectionCheckpointFixture("quality", 1),
				dollars: 1,
			})
			await publishRecoveredInspection({ inspectionId, withoutComparison: true })
			// Preserve the enriched title and rank for recording after an outage.
			await db
				.update(inspectionFindings)
				.set({ title: "Unbounded orders", severityRank: 1 })
				.where(eq(inspectionFindings.topicId, checkpointOptions.topicId))
			await refreshReportChapterTitlesAndRanks(inspectionId)
			// Rerank the open finding in a later Inspection without changing its last-seen ID.
			await startFullInspection(checkpointOptions)
			await db
				.update(inspectionFindings)
				.set({ severityRank: 7 })
				.where(eq(inspectionFindings.topicId, checkpointOptions.topicId))
			await refreshReportChapterTitlesAndRanks(inspectionId)
			// Clear the movable pointer and verify the original membership still selects one chapter.
			await db
				.update(inspectionFindings)
				.set({
					lastSeenInspectionId: null,
					firstInspectionId: null,
					status: "fixed",
					title: "Later title",
					severityRank: 2,
					mechanism: "Later cause",
					fix: "Later fix",
				})
				.where(eq(inspectionFindings.topicId, checkpointOptions.topicId))
			// Reject a late enrichment retry after a subsequent fix.
			await refreshReportChapterTitlesAndRanks(inspectionId)
			const [receipt] = await db
				.select({ payload: inspectionSteps.payload })
				.from(inspectionSteps)
				.where(
					and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, "report-chapter-findings")),
				)
			expect(receipt?.payload).toMatchObject([
				{
					status: "open",
					title: "Unbounded orders",
					severityRank: 1,
					mechanism: "Loads unbounded orders",
					fix: "Use pagination",
				},
			])
			// Select the original edition through its published IDs.
			const scope = await inspectionChapterScope(inspectionId, checkpointOptions.topicId, "quality", true)
			const findings = await db
				.select({ id: inspectionFindings.id })
				.from(inspectionFindings)
				.where(and(eq(inspectionFindings.topicId, checkpointOptions.topicId), scope))
			expect(findings).toHaveLength(1)
			// An older recovered report lacks this receipt and must restore the checkpoint's text.
			await db
				.delete(inspectionSteps)
				.where(
					and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, "report-chapter-findings")),
				)
			await db
				.update(inspectionFindings)
				.set({ status: "open" })
				.where(eq(inspectionFindings.topicId, checkpointOptions.topicId))
			const original = toInspectionCheckpointFixture("quality", 1)
			const readArchive = spyOn(recovery, "recoverInspectionEvidence").mockResolvedValue({
				source: "R2",
				checkpoint: original,
				reports: original.pass.findings,
			})
			// Retry once and verify the second pass leaves the original receipt alone.
			for (let attempt = 0; attempt < 2; attempt++) {
				await restoreInspectionChapters(inspectionId, checkpointOptions.topicId, checkpointOptions.commitSha, "quality")
			}
			expect(readArchive).toHaveBeenCalledTimes(1)
			expect(await readReportChapters(inspectionId)).toMatchObject([
				{ mechanism: "Loads unbounded orders", fix: "Use pagination" },
			])
		})
	},
)
