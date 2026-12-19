import { expect, spyOn, test } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import * as reservations from "@carlnotes/models/spendReservations"
import * as monitoring from "@carlnotes/server/monitoring"
import { and, eq } from "drizzle-orm"
import * as mediaSettings from "../podcast/podcastMediaSettings"
import * as episodes from "../podcast/publishPodcastEpisode"
import * as temporal from "../temporalClient"
import * as videoWorkflow from "../topicVideo/topicVideoWorkflowClient"
import * as mediaAccess from "./inspectionMediaAccess"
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
import { setUpInspectionRecoveryTests, withInspectionFixture } from "./inspectionRecoveryTestFixtures"
import { resumeInspectionReportMedia } from "./inspectionReportMedia"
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

for (const stage of ["done", "recording"] as const) {
	test.skipIf(!isIsolatedInspectionDatabase)(
		`unreachable email recipients cannot starve the next batch of published reports during ${stage}`,
		async () => {
			await withInspectionFixture("performance", async ({ charge: { ownerId, inspectionId }, topicId }) => {
				// Queue more deliveries than one page can hold.
				const deliveryIds = Array.from({ length: 101 }, () => crypto.randomUUID())
				await db.insert(inspections).values(
					deliveryIds.map((id, index) => ({
						id,
						topicId,
						ownerId,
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
			})
		},
		30000,
	)
}

test.skipIf(!isIsolatedInspectionDatabase)(
	"retrying a committed final stage releases its hold without closing the stage again",
	async () => {
		await withInspectionFixture("quality", async ({ charge }) => {
			// Simulate a crash after the terminal write.
			const { inspectionId, reservedCents, ownerId } = charge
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
		await withInspectionFixture("quality", async ({ topicId, charge: { inspectionId, ownerId } }) => {
			// Start from a published report whose media deadline passed after email delivery.
			const podcastEpisodeId = crypto.randomUUID()
			await db
				.update(inspections)
				.set({ status: "succeeded", stage: "recording", emailState: "sent", updatedAt: new Date(0) })
				.where(eq(inspections.id, inspectionId))
			await db
				.insert(podcastEpisodes)
				.values({ id: podcastEpisodeId, inspectionId, ownerId, topicId, kind: "inspection" })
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
			// Clear the movable pointer and verify the original membership still selects one chapter.
			await db
				.update(inspectionFindings)
				.set({
					lastSeenInspectionId: null,
					firstInspectionId: null,
					status: "fixed",
					mechanism: "Later cause",
					fix: "Later fix",
				})
				.where(eq(inspectionFindings.topicId, checkpointOptions.topicId))
			// Preserve the open status at publication even after a subsequent fix.
			const [receipt] = await db
				.select({ payload: inspectionSteps.payload })
				.from(inspectionSteps)
				.where(
					and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, "report-chapter-findings")),
				)
			expect(receipt?.payload).toMatchObject([
				{ status: "open", mechanism: "Loads unbounded orders", fix: "Use pagination" },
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

test.skipIf(!isIsolatedInspectionDatabase)(
	"recover a final recording even when its interim film is ready",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId, ownerId }, topicId }) => {
			// Simulate an interrupted final publication with a playable earlier edition.
			const podcastEpisodeId = crypto.randomUUID()
			await db.insert(podcastEpisodes).values({
				id: podcastEpisodeId,
				inspectionId,
				ownerId,
				topicId,
				kind: "inspection",
				status: "published",
				audioKey: "prior/audio",
			})
			await db.insert(topicVideos).values({ podcastEpisodeId, status: "ready" })
			await db.insert(inspectionSteps).values({
				topicId,
				inspectionId,
				stepKey: "interrupted-report",
				revision: 0,
				payload: { replaceInterim: true },
			})
			// Keep the replacement pending while the first workflow owns the recording identity.
			spyOn(mediaAccess, "loadInspectionMediaOwnerId").mockResolvedValue(ownerId)
			spyOn(mediaSettings, "isInspectionRecordingPaused").mockResolvedValue(false)
			spyOn(temporal, "readWorkflowStatus").mockResolvedValueOnce("RUNNING").mockResolvedValue("COMPLETED")
			const submit = spyOn(temporal, "startWorkflowOnce").mockResolvedValue(undefined)
			await resumeInspectionReportMedia(inspectionId)
			expect(submit).not.toHaveBeenCalled()
			// Start the stored edition when the original finishes.
			await resumeInspectionReportMedia(inspectionId)
			expect(submit).toHaveBeenCalledWith(
				expect.objectContaining({
					args: [{ inspectionId, fromStoredReport: true, replaceInterim: true }],
					workflowIdReusePolicy: undefined,
				}),
			)
		})
	},
)

test.skipIf(!isIsolatedInspectionDatabase)(
	"retain a replacement request until the film matches the resumed audio",
	async () => {
		await withInspectionFixture("quality", async ({ charge: { inspectionId, ownerId }, topicId }) => {
			// Leave the old film playable after the replacement recording commits.
			const podcastEpisodeId = crypto.randomUUID()
			await db.insert(podcastEpisodes).values({
				id: podcastEpisodeId,
				inspectionId,
				ownerId,
				topicId,
				kind: "inspection",
				status: "published",
				audioKey: "episode/resumed/audio.mp3",
			})
			await db.insert(topicVideos).values({ podcastEpisodeId, status: "ready", filmKey: "interim.mp4" })
			await db
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey: "report-film-pending", revision: 0, payload: true })
			// Simulate a workflow collision that cannot confirm the replacement was rendered.
			spyOn(mediaAccess, "loadInspectionMediaOwnerId").mockResolvedValue(ownerId)
			spyOn(mediaSettings, "selectNewTopicVideoRenderVersion").mockResolvedValue(4)
			const start = spyOn(videoWorkflow, "startTopicVideoRenderWorkflow").mockResolvedValue(undefined)
			await resumeInspectionReportMedia(inspectionId)
			expect(start).toHaveBeenCalledTimes(1)
			// Retire the request only when the new film is ready.
			const readPendingMedia = async (): Promise<{ key: string }[]> =>
				db
					.select({ key: inspectionSteps.stepKey })
					.from(inspectionSteps)
					.where(eq(inspectionSteps.inspectionId, inspectionId))
			expect(await readPendingMedia()).toHaveLength(1)
			// Finish rendering the new edition and retry the sweep.
			await db
				.update(topicVideos)
				.set({ filmKey: "film-resumed-version.mp4" })
				.where(eq(topicVideos.podcastEpisodeId, podcastEpisodeId))
			await resumeInspectionReportMedia(inspectionId)
			expect(start).toHaveBeenCalledTimes(1)
			expect(await readPendingMedia()).toHaveLength(0)
		})
	},
)
