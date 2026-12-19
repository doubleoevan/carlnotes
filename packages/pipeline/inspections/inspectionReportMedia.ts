import {
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_TASK_QUEUE,
	toInspectionPodcastEpisodeWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { reportError } from "@carlnotes/server/monitoring"
import { and, asc, eq, gt, inArray, isNotNull } from "drizzle-orm"
import { isInspectionRecordingPaused, selectNewTopicVideoRenderVersion } from "../podcast/podcastMediaSettings"
import { readWorkflowStatus, startWorkflowOnce } from "../temporalClient"
import { startTopicVideoRenderWorkflow } from "../topicVideo/topicVideoWorkflowClient"
import { readInspectionStep } from "./inspectionCost"
import { loadInspectionMediaOwnerId } from "./inspectionMediaAccess"

/**
 * Submits missing recordings or topic videos and keeps blocked requests pending.
 */
export async function resumeInspectionReportMedia(inspectionId: string): Promise<void> {
	const [storedEpisode] = await db
		.select({
			id: podcastEpisodes.id,
			status: podcastEpisodes.status,
			audioKey: podcastEpisodes.audioKey,
			film: topicVideos.status,
			filmKey: topicVideos.filmKey,
		})
		.from(podcastEpisodes)
		.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(eq(podcastEpisodes.inspectionId, inspectionId))
	// Respect removals even if recovery was queued while the original recording was still playing.
	if (storedEpisode?.status === "removed") {
		return acknowledgeMedia(inspectionId, true)
	}
	const request = await readInspectionStep<{ replaceInterim?: boolean }>(inspectionId, "interrupted-report")
	const hasResumedAudio = Boolean(storedEpisode?.audioKey?.includes("/resumed/"))
	const replaceInterim = request?.replaceInterim && !hasResumedAudio
	// A ready interim film is still playable while a new edition waits to start.
	if (
		!replaceInterim &&
		storedEpisode?.film === "ready" &&
		(!hasResumedAudio || storedEpisode.filmKey?.includes("-resumed-"))
	) {
		return acknowledgeMedia(inspectionId, true)
	}
	// Leave an active render alone until the sweep can verify its output.
	if (!replaceInterim && storedEpisode?.film === "rendering") {
		return
	}
	// Keep a paused recording or film eligible for the next sweep.
	if (!(await loadInspectionMediaOwnerId(inspectionId))) {
		return
	}

	if (storedEpisode?.status === "published" && !replaceInterim) {
		const renderVersion = await selectNewTopicVideoRenderVersion()
		if (!renderVersion) {
			return
		}
		// Use the same release setting as a newly recorded film.
		await startTopicVideoRenderWorkflow({
			podcastEpisodeId: storedEpisode.id,
			renderVersion,
			isPlatformBilled: true,
		})
	} else {
		return resumeReportRecording(
			inspectionId,
			!!replaceInterim,
			storedEpisode?.film === "rendering",
			storedEpisode?.status === "failed",
		)
	}
	await acknowledgeMedia(inspectionId)
}

// Wait for the prior edition before reusing its recording identity.
async function resumeReportRecording(
	inspectionId: string,
	replaceInterim: boolean,
	isRendering: boolean,
	hasFailed: boolean,
): Promise<void> {
	if (await isInspectionRecordingPaused()) {
		return
	}
	const workflowId = toInspectionPodcastEpisodeWorkflowId(inspectionId)
	if (replaceInterim && (isRendering || (await readWorkflowStatus(workflowId)) === "RUNNING")) {
		return
	}
	// Give a failed or replaced recording a fresh set of clip keys.
	const recoveryOptions = replaceInterim || hasFailed ? { replaceInterim: true } : {}
	await startWorkflowOnce({
		workflow: INSPECTION_PODCAST_EPISODE_WORKFLOW,
		taskQueue: INSPECTION_TASK_QUEUE,
		workflowId,
		args: [{ inspectionId, fromStoredReport: true, ...recoveryOptions }],
		workflowIdReusePolicy: replaceInterim ? undefined : "ALLOW_DUPLICATE_FAILED_ONLY",
	})
	// Stop polling after Temporal accepts responsibility.
	await acknowledgeMedia(inspectionId)
}

const recordingKeys = ["interrupted-report", "report-media-pending"]
const mediaRequests = inArray(inspectionSteps.stepKey, [...recordingKeys, "report-film-pending"])
async function acknowledgeMedia(inspectionId: string, isFilmComplete = false): Promise<void> {
	// Keep the replacement queued until its own film is ready or the owner removes the episode.
	const completed = isFilmComplete ? mediaRequests : inArray(inspectionSteps.stepKey, recordingKeys)
	await db.delete(inspectionSteps).where(and(eq(inspectionSteps.inspectionId, inspectionId), completed))
}

/**
 * Pages through pending deliveries without letting one unavailable repository block others.
 */
export async function recoverInspectionReportMedia(signal: AbortSignal): Promise<void> {
	let lastInspectionId: string | undefined
	while (!signal.aborted) {
		// Rejoin only terminal Inspections with a live Topic.
		const mediaRequestsPage: { id: string }[] = await db
			.selectDistinct({ id: inspectionSteps.inspectionId })
			.from(inspectionSteps)
			.innerJoin(inspections, eq(inspections.id, inspectionSteps.inspectionId))
			.where(
				and(
					mediaRequests,
					eq(inspections.status, "succeeded"),
					eq(inspections.stage, "done"),
					isNotNull(inspections.topicId),
					lastInspectionId ? gt(inspectionSteps.inspectionId, lastInspectionId) : undefined,
				),
			)
			.orderBy(asc(inspectionSteps.inspectionId))
			.limit(50)
		// A failed submission stays pending without blocking the rest of the page.
		if (!mediaRequestsPage.length) {
			return
		}
		for (const { id: inspectionId } of mediaRequestsPage) {
			signal.throwIfAborted()
			lastInspectionId = inspectionId
			// Preserve the request if the Temporal client cannot confirm a start.
			try {
				await resumeInspectionReportMedia(inspectionId)
			} catch (error) {
				reportError(error, "inspection", { inspectionId: inspectionId, step: "recording" })
			}
		}
	}
}
