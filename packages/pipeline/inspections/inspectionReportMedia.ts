import {
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_TASK_QUEUE,
	toInspectionPodcastEpisodeWorkflowId,
} from "@carlnotes/contracts/inspectionWork"
import { db } from "@carlnotes/db"
import { PENDING_INSPECTION_FILM_STEP_KEY, PENDING_INSPECTION_SCRIPT_STEP_KEY } from "@carlnotes/db/inspectionExecution"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { reportError } from "@carlnotes/server/monitoring"
import { and, asc, eq, gt, inArray, isNotNull } from "drizzle-orm"
import { isInspectionRecordingPaused, selectNewTopicVideoRenderVersion } from "../podcast/podcastMediaSettings"
import { readWorkflowStatus, startWorkflowOnce } from "../temporalClient"
import { startTopicVideoRenderWorkflow } from "../topicVideo/topicVideoWorkflowClient"
import { readInspectionStep } from "./inspectionCost"
import {
	deferInspectionScriptRetry,
	loadInspectionMediaBilledUserId,
	type PendingInspectionScript,
	requestInspectionScript,
} from "./inspectionMediaAccess"
import { verifyPausedProvider } from "./inspectionProviderRecovery"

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
	// Honor the delay between recovery attempts.
	const request = await readInspectionStep<{ replaceInterim?: boolean }>(inspectionId, "interrupted-report")
	const hasResumedAudio = Boolean(storedEpisode?.audioKey?.includes("/resumed/"))
	const pendingScriptRetry = await readInspectionStep<PendingInspectionScript>(
		inspectionId,
		PENDING_INSPECTION_SCRIPT_STEP_KEY,
	)
	if (shouldWaitForScript(pendingScriptRetry, hasResumedAudio)) {
		return
	}
	const replaceInterim = (pendingScriptRetry || request?.replaceInterim) && !hasResumedAudio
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
	if (!(await loadInspectionMediaBilledUserId(inspectionId))) {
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
			pendingScriptRetry,
		)
	}
	await acknowledgeMedia(inspectionId)
}

function shouldWaitForScript(
	pendingScriptRetry: PendingInspectionScript | undefined,
	hasResumedAudio: boolean,
): boolean {
	if (!pendingScriptRetry || pendingScriptRetry === true || hasResumedAudio) {
		return false
	}
	// Read the original timestamp field from the recovery request.
	const { retryAt: retryAtMs } = pendingScriptRetry
	return retryAtMs > Date.now()
}

// Wait for the prior edition before reusing its recording identity.
async function resumeReportRecording(
	inspectionId: string,
	replaceInterim: boolean,
	isRendering: boolean,
	hasFailed: boolean,
	pendingScriptRetry?: PendingInspectionScript,
): Promise<void> {
	if (await isInspectionRecordingPaused()) {
		return
	}
	const workflowId = toInspectionPodcastEpisodeWorkflowId(inspectionId)
	if (replaceInterim && (isRendering || (await readWorkflowStatus(workflowId)) === "RUNNING")) {
		return
	}
	// Authorize only the queued script, including a first recording after interruption.
	const [report] = await db
		.select({ topicId: inspections.topicId, paused: inspections.providerPause })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))
	if (!report?.topicId) {
		return
	}
	// Keep the grant until publication commits.
	await requestInspectionScript(inspectionId, report.topicId)
	// Verify a paused provider using the original account before retrying audio.
	if (report.paused) {
		await verifyPausedProvider(inspectionId)
		// Recheck the pause after provider verification.
		const [current] = await db
			.select({ paused: inspections.providerPause })
			.from(inspections)
			.where(eq(inspections.id, inspectionId))
		if (!current || current.paused) {
			return
		}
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
	// Keep a pending script eligible for the next retry after this submission.
	await deferInspectionScriptRetry(inspectionId, pendingScriptRetry)
	await acknowledgeMedia(inspectionId)
}

const RECORDING_STEP_KEYS = ["interrupted-report", "report-media-pending"]
// whether a step row asks for a recording or a film of a published report. the row is deleted once the recording or the
// film is ready
export const pendingMediaRequestFilter = inArray(inspectionSteps.stepKey, [
	...RECORDING_STEP_KEYS,
	PENDING_INSPECTION_SCRIPT_STEP_KEY,
	PENDING_INSPECTION_FILM_STEP_KEY,
])
async function acknowledgeMedia(inspectionId: string, isFilmComplete = false): Promise<void> {
	// Keep the replacement queued until its own film is ready or the owner removes the episode.
	const completedRequestFilter = isFilmComplete
		? pendingMediaRequestFilter
		: inArray(inspectionSteps.stepKey, RECORDING_STEP_KEYS)
	await db.delete(inspectionSteps).where(and(eq(inspectionSteps.inspectionId, inspectionId), completedRequestFilter))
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
					pendingMediaRequestFilter,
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
				reportError(error, "inspection", { inspectionId, step: "recording" })
			}
		}
	}
}
