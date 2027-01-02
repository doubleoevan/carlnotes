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
	const action = toMediaAction(
		pendingScriptRetry,
		!!request?.replaceInterim,
		hasResumedAudio,
		storedEpisode?.film === "rendering",
	)
	if (action === "wait") {
		return
	}
	const replaceInterim = action === "replace"
	// A ready interim film is still playable while a new edition waits to start.
	if (
		!replaceInterim &&
		storedEpisode?.film === "ready" &&
		(!hasResumedAudio || storedEpisode.filmKey?.includes("-resumed-"))
	) {
		return acknowledgeMedia(inspectionId, true)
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

// Apply the same retry and render checks on the page and immediately before a start.
function toMediaAction(
	pendingScript: PendingInspectionScript | undefined,
	replaceInterim: boolean,
	hasResumedAudio: boolean,
	isRendering: boolean,
): "wait" | "replace" | "resume" {
	if (shouldWaitForScript(pendingScript, hasResumedAudio)) {
		return "wait"
	}
	// Replace only the interim edition.
	if ((pendingScript || replaceInterim) && !hasResumedAudio) {
		return "replace"
	}
	return isRendering ? "wait" : "resume"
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

// Exclude only work that would return without writing. Recheck everything else in resumeInspectionReportMedia.
async function waitingMediaIds(inspectionIds: string[]): Promise<Set<string>> {
	const episodes = await db
		.select({
			inspectionId: podcastEpisodes.inspectionId,
			status: podcastEpisodes.status,
			audioKey: podcastEpisodes.audioKey,
			film: topicVideos.status,
		})
		.from(podcastEpisodes)
		.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
		.where(inArray(podcastEpisodes.inspectionId, inspectionIds))
	const byInspection = new Map(episodes.map((episode) => [episode.inspectionId, episode]))
	// Read the two requests together, including reports without a recording.
	const steps = await db
		.select({
			inspectionId: inspectionSteps.inspectionId,
			stepKey: inspectionSteps.stepKey,
			payload: inspectionSteps.payload,
		})
		.from(inspectionSteps)
		.where(
			and(
				inArray(inspectionSteps.inspectionId, inspectionIds),
				inArray(inspectionSteps.stepKey, ["interrupted-report", PENDING_INSPECTION_SCRIPT_STEP_KEY]),
			),
		)
	const requests = Map.groupBy(steps, (step) => step.inspectionId)
	// Always acknowledge removals, even if a script is waiting.
	const waiting = new Set<string>()
	for (const inspectionId of inspectionIds) {
		const episode = byInspection.get(inspectionId)
		if (episode?.status === "removed") {
			continue
		}
		// Match both step keys to this request only.
		const stored = requests.get(inspectionId)
		const script = stored?.find((step) => step.stepKey === PENDING_INSPECTION_SCRIPT_STEP_KEY)?.payload as
			| PendingInspectionScript
			| undefined
		// Leave the durable request in place until its delay or render ends.
		const interrupted = stored?.find((step) => step.stepKey === "interrupted-report")?.payload as
			| { replaceInterim?: boolean }
			| undefined
		// Treat already replaced audio like the individual recovery.
		const hasResumedAudio = !!episode?.audioKey?.includes("/resumed/")
		if (
			toMediaAction(script, !!interrupted?.replaceInterim, hasResumedAudio, episode?.film === "rendering") === "wait"
		) {
			waiting.add(inspectionId)
		}
	}
	// Pass only the IDs that can safely wait until the next sweep.
	return waiting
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
		// Fall back to individual reads if the page cannot be checked.
		signal.throwIfAborted()
		const waiting = await waitingMediaIds(mediaRequestsPage.map((row) => row.id)).catch((error) => {
			signal.throwIfAborted()
			reportError(error, "inspection", { step: "recording" })
			return new Set<string>()
		})
		// Advance the cursor on skipped requests too.
		for (const { id: inspectionId } of mediaRequestsPage) {
			signal.throwIfAborted()
			lastInspectionId = inspectionId
			if (waiting.has(inspectionId)) {
				continue
			}
			// Preserve the request if the Temporal client cannot confirm a start.
			try {
				await resumeInspectionReportMedia(inspectionId)
			} catch (error) {
				reportError(error, "inspection", { inspectionId, step: "recording" })
			}
		}
	}
}
