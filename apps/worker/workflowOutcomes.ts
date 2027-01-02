import type { BotAnalyticsEvent } from "@carlnotes/contracts/analyticsEvents"
import { HOUR_MS } from "@carlnotes/contracts/time"
import { readRedisJson, saveRedisJson } from "@carlnotes/db/redis"
import { loadTakenRateLimitSlots, takeRateLimitSlot } from "@carlnotes/db/redisRateLimits"
import { getClient, withClientDeadline } from "@carlnotes/pipeline/temporalClient"
import { trackBotEvent } from "@carlnotes/server/analytics"
import { isMonitoringStarted, recordOperation } from "@carlnotes/server/monitoring"
import { traceWorkflowTimeline } from "@carlnotes/server/monitoringTracing"
import type { WorkflowTimeline } from "./workflows/workflowTelemetry"

// add only domain events without an existing owner
const eventsByWorkflow: Record<string, BotAnalyticsEvent[]> = {
	updateTopicMemoriesWorkflow: ["topic_memories_extraction_failed"],
	backfillTopicMemoriesWorkflow: ["topic_memories_backfill_finished"],
	sendScanEmailWorkflow: ["scan_email_sent", "scan_email_failed"],
	sendScanPushWorkflow: ["scan_push_finished"],
	sendChatMentionPushWorkflow: ["chat_mention_push_finished"],
	recordPodcastEpisodeWorkflow: ["episode_recorded", "episode_recording_failed"],
	recordInspectionPodcastEpisodeWorkflow: ["inspection_episode_recorded", "inspection_episode_recording_failed"],
	recordRecentUpdatesVideoWorkflow: ["recent_updates_video_recorded", "recent_updates_video_recording_failed"],
	renderTopicPodcastEpisodeVideoWorkflow: ["episode_video_rendered"],
	rebuildTopicPodcastEpisodeVideoWorkflow: ["episode_video_rebuild_failed"],
	backfillTopicPodcastEpisodeVideosWorkflow: ["topic_video_backfill_finished"],
	renderTopicImageWorkflow: ["topic_image_rendered", "topic_image_render_failed"],
	backfillTopicImagesWorkflow: ["topic_image_backfill_finished"],
	publishTopicPostWorkflow: ["topic_post_publication_finished"],
	summarizeTopicPostWorkflow: ["topic_post_summary_finished"],
	publishExplainerTopicPostWorkflow: ["topic_post_publication_finished"],
	recordTopicPostDiscussionWorkflow: ["topic_post_discussion_recorded", "topic_post_discussion_failed"],
	receivePersonalSourcesEmail: ["personal_sources_email_finished"],
	summarizePersonalSourcesContext: ["personal_sources_summary_finished"],
	distillPersonalSourcesContext: ["personal_sources_summary_finished"],
	processAttachment: ["attachment_processed", "attachment_processing_failed"],
	screenSourceWorkflow: ["source_screened", "source_screening_failed"],
	buildDashboardSnapshotsWorkflow: ["dashboard_snapshots_finished"],
	buildPlatformDashboardWorkflow: ["platform_dashboard_finished"],
	closeAccountWorkflow: ["account_close_failed"],
}

export function workflowOutcome(
	workflowType: string,
	terminalOutcome: WorkflowTimeline["outcome"],
): BotAnalyticsEvent | undefined {
	// omit a terminal event when the workflow continues
	if (terminalOutcome === "continued") {
		return undefined
	}

	// use a shared completion event for workflows that report every outcome
	const [primaryEvent, failureEvent] = eventsByWorkflow[workflowType] ?? []
	if (primaryEvent?.endsWith("_finished")) {
		return primaryEvent
	}

	// prefer the dedicated failure event when one exists
	if (terminalOutcome === "failed") {
		return failureEvent ?? (primaryEvent?.endsWith("_failed") ? primaryEvent : undefined)
	}

	// reserve success events for completed work
	if (terminalOutcome === "succeeded" && !primaryEvent?.endsWith("_failed")) {
		return primaryEvent
	}
	return undefined
}

// keep the two terminal storage waits within one second of the Workflow Task budget
const WORKFLOW_TELEMETRY_WAIT_MS = 500

/** Bounds a sink's wait while allowing a late database write to finish. */
export async function withWorkflowTelemetryDeadline<OperationResult>(
	telemetryOperation: Promise<OperationResult>,
): Promise<OperationResult | null> {
	// observe late failures even when the timer wins
	let deadlineTimer: ReturnType<typeof setTimeout> | undefined
	const deadlinePromise = new Promise<null>((resolveDeadline) => {
		deadlineTimer = setTimeout(() => resolveDeadline(null), WORKFLOW_TELEMETRY_WAIT_MS)
	})

	// release the timer as soon as storage responds
	try {
		return await Promise.race([telemetryOperation, deadlinePromise])
	} catch {
		return null
	} finally {
		clearTimeout(deadlineTimer)
	}
}

function workflowClaimKey(runId: string): string {
	return `workflow-telemetry:${runId}`
}

/** Reports a live or recovered workflow outcome after checking the run claim. */
export async function finishWorkflow(
	runId: string,
	workflowType: string,
	workflowTimeline: WorkflowTimeline,
	outcomeSource: "live" | "recovery" = "live",
	recoverStages?: () => Promise<WorkflowTimeline["stages"]>,
): Promise<void> {
	if (!isMonitoringStarted() && !Bun.env.POSTHOG_API_KEY) {
		return
	}

	// honor a late denial even after the live sink stops waiting
	const claimWaitMs = await takeRateLimitSlot({ key: workflowClaimKey(runId), slotMs: 48 * HOUR_MS }).catch(() => null)

	// retry a visibility page before advancing past a missing claim
	if (claimWaitMs === null && outcomeSource === "recovery") {
		throw Error("Workflow recovery claim unavailable")
	}
	if (claimWaitMs !== null && claimWaitMs > 0) {
		return
	}

	// trace each claimed run including a continuation
	const { start: workflowStartMs, end: workflowEndMs, outcome: terminalOutcome } = workflowTimeline
	recordOperation(workflowType, terminalOutcome, workflowEndMs - workflowStartMs)
	// read history only for a claimed termination and retain the visibility outcome on timeout
	const recoveredStages = recoverStages ? await withWorkflowTelemetryDeadline(recoverStages()) : null
	traceWorkflowTimeline(
		runId,
		workflowType,
		recoveredStages ? { ...workflowTimeline, stages: recoveredStages } : workflowTimeline,
	)
	if (terminalOutcome === "continued") {
		return
	}

	reportTerminalEvents(workflowType, workflowTimeline)
}

function reportTerminalEvents(workflowType: string, workflowTimeline: WorkflowTimeline): void {
	// count the terminal run and check whether publication completed
	const { start: workflowStartMs, end: workflowEndMs, outcome: terminalOutcome } = workflowTimeline
	const workflowProperties = {
		entryPoint: "worker",
		workflow: workflowType,
		outcome: terminalOutcome,
		durationMs: workflowEndMs - workflowStartMs,
	}
	trackBotEvent("workflow_finished", "worker", workflowProperties)
	const isEpisodeRecording =
		workflowType === "recordPodcastEpisodeWorkflow" || workflowType === "recordInspectionPodcastEpisodeWorkflow"
	const workflowEvent = workflowOutcome(
		workflowType,
		workflowTimeline.hasPublishedEpisode && terminalOutcome === "partial" ? "succeeded" : terminalOutcome,
	)
	if (isEpisodeRecording && terminalOutcome === "succeeded" && !workflowTimeline.hasPublishedEpisode) {
		return
	}
	if (workflowEvent) {
		trackBotEvent(workflowEvent, "worker", workflowProperties)
	}
}

// resume the same query after four pages on a busy sweep
type RecoveryCursor = { start: number; end: number; token: string }
const recoveryCursorKey = "workflow-telemetry:closed-through"
type TemporalClient = Awaited<ReturnType<typeof getClient>>
type VisibilityPage = Awaited<ReturnType<TemporalClient["workflowService"]["listWorkflowExecutions"]>>

function recoveryWindow(nowMs: number, savedCursor: RecoveryCursor | number | null): RecoveryCursor {
	// discard an invalid cursor to keep the sweep moving
	const earliestStartMs = nowMs - 24 * HOUR_MS

	// validate the saved token and its original time window
	if (
		savedCursor &&
		typeof savedCursor === "object" &&
		savedCursor.token &&
		savedCursor.start >= earliestStartMs &&
		savedCursor.end > savedCursor.start &&
		savedCursor.end <= nowMs
	) {
		// resume the same query for the next page
		return savedCursor
	}

	// bound the next window and overlap recent closes
	const previousStartMs = typeof savedCursor === "number" ? savedCursor : savedCursor?.start
	const windowStartMs = Math.max(earliestStartMs, Math.min(nowMs - HOUR_MS, previousStartMs ?? nowMs - HOUR_MS))
	return { start: windowStartMs, end: Math.min(nowMs - 60000, windowStartMs + 2 * HOUR_MS), token: "" }
}

type ClosedWorkflowRun = NonNullable<VisibilityPage["executions"]>[number]

// reconstruct intervals from one bounded page of metadata without decoding activity inputs or results
async function terminatedStages(
	temporalClient: TemporalClient,
	closedWorkflowRun: ClosedWorkflowRun,
): Promise<WorkflowTimeline["stages"]> {
	const historyResponse = await temporalClient.connection.withDeadline(Date.now() + 450, () =>
		temporalClient.workflowService.getWorkflowExecutionHistory({
			namespace: temporalClient.options.namespace,
			execution: closedWorkflowRun.execution,
			maximumPageSize: 128,
		}),
	)
	// exclude incomplete intervals when history continues beyond this page
	const historyEvents = historyResponse.history?.events ?? []
	const workflowCloseTime =
		!historyResponse.nextPageToken?.length && historyEvents.length <= 128 ? closedWorkflowRun.closeTime : null
	return activityIntervals(historyEvents.slice(0, 128), workflowCloseTime)
}

type HistoryResponse = Awaited<ReturnType<TemporalClient["workflowService"]["getWorkflowExecutionHistory"]>>
type HistoryEvents = NonNullable<NonNullable<HistoryResponse["history"]>["events"]>

function timestampMs(workflowTimestamp: NonNullable<ClosedWorkflowRun["startTime"]>): number {
	return Number(workflowTimestamp.seconds) * 1000 + Math.floor((workflowTimestamp.nanos ?? 0) / 1e6)
}

function activityIntervals(
	historyEvents: HistoryEvents,
	workflowCloseTime: ClosedWorkflowRun["closeTime"],
): WorkflowTimeline["stages"] {
	const activityStages: WorkflowTimeline["stages"] = []
	const scheduledAtMsByEventId = new Map<string, number>()
	for (const historyEvent of historyEvents) {
		// correlate by numeric history IDs only, never by customer-defined names
		const eventTime = historyEvent.eventTime
		if (!eventTime) {
			continue
		}
		// remember the start until the corresponding activity closes
		const eventTimeMs = timestampMs(eventTime)
		if (historyEvent.activityTaskScheduledEventAttributes && historyEvent.eventId) {
			scheduledAtMsByEventId.set(String(historyEvent.eventId), eventTimeMs)
			continue
		}

		// include the queue interval and mark unsuccessful activity closes
		const completedActivity = historyEvent.activityTaskCompletedEventAttributes
		const activityClose =
			completedActivity ??
			historyEvent.activityTaskFailedEventAttributes ??
			historyEvent.activityTaskCanceledEventAttributes ??
			historyEvent.activityTaskTimedOutEventAttributes
		// discard events without a matching schedule in the bounded page
		const scheduledEventId = String(activityClose?.scheduledEventId)
		const activityStartMs = scheduledAtMsByEventId.get(scheduledEventId)
		if (activityStartMs !== undefined) {
			activityStages.push({
				name: "recoveredActivity",
				start: activityStartMs,
				end: eventTimeMs,
				count: 1,
				failed: completedActivity ? 0 : 1,
			})
			scheduledAtMsByEventId.delete(scheduledEventId)
		}
	}

	// close unfinished work at termination only if the complete history fits on this page
	if (workflowCloseTime) {
		const terminationMs = timestampMs(workflowCloseTime)
		for (const activityStartMs of scheduledAtMsByEventId.values()) {
			activityStages.push({
				name: "recoveredActivity",
				start: activityStartMs,
				end: terminationMs,
				count: 1,
				failed: 1,
			})
		}
	}
	return activityStages
}

type RecoverableRun = {
	runId: string
	workflowType: string
	timeline: WorkflowTimeline
	terminatedRun: ClosedWorkflowRun | undefined
}

function toRecoverableRuns(visibilityPage: VisibilityPage): RecoverableRun[] {
	// Collect only complete, recoverable executions for this page.
	const eligibleRuns: RecoverableRun[] = []
	for (const closedWorkflowRun of visibilityPage.executions ?? []) {
		const workflowType = closedWorkflowRun.type?.name
		const runId = closedWorkflowRun.execution?.runId

		// require a complete visibility record for each closed workflow
		if (
			!runId ||
			!workflowType ||
			!closedWorkflowRun.closeTime ||
			!closedWorkflowRun.startTime ||
			// recover only cancellations, terminations and timeouts
			![4, 5, 7].includes(Number(closedWorkflowRun.status))
		) {
			continue
		}
		// skip workflows without a recorded outcome
		if (
			!Object.hasOwn(eventsByWorkflow, workflowType) &&
			!["runTopicScanWorkflow", "runInspectionWorkflow"].includes(workflowType)
		) {
			continue
		}
		// Reconstruct the timeline before reading claims so incomplete rows need no Redis lookup.
		const timeline: WorkflowTimeline = {
			start: timestampMs(closedWorkflowRun.startTime),
			end: timestampMs(closedWorkflowRun.closeTime),
			stages: [],
			outcome: Number(closedWorkflowRun.status) === 4 ? "stopped" : "failed",
		}
		const terminatedRun = Number(closedWorkflowRun.status) === 5 ? closedWorkflowRun : undefined
		eligibleRuns.push({ runId, workflowType, timeline, terminatedRun })
	}

	return eligibleRuns
}

async function recordClosedWorkflows(temporalClient: TemporalClient, visibilityPage: VisibilityPage): Promise<void> {
	const eligibleRuns = toRecoverableRuns(visibilityPage)
	// Skip previously claimed runs but let the atomic claim settle a race with a live sink.
	const heldKeys = await loadTakenRateLimitSlots(eligibleRuns.map((run) => workflowClaimKey(run.runId)))
	for (const { runId, workflowType, timeline, terminatedRun } of eligibleRuns) {
		if (heldKeys.has(workflowClaimKey(runId))) {
			continue
		}
		// Keep the history read behind the claim for terminated runs.
		await finishWorkflow(
			runId,
			workflowType,
			timeline,
			"recovery",
			terminatedRun ? () => terminatedStages(temporalClient, terminatedRun) : undefined,
		)
	}
}

// overlap windows to catch late reports of externally closed workflows
export async function recoverWorkflowOutcomes(): Promise<void> {
	if (!isMonitoringStarted() && !Bun.env.POSTHOG_API_KEY) {
		return
	}

	// restore the recovery window and query only external closes
	const savedCursor = await readRedisJson<RecoveryCursor | number>(recoveryCursorKey)
	const recoveryCursor = recoveryWindow(Date.now(), savedCursor)
	const temporalClient = await getClient()
	const visibilityQuery = `CloseTime >= "${new Date(recoveryCursor.start).toISOString()}" AND CloseTime < "${new Date(recoveryCursor.end).toISOString()}" AND ExecutionStatus IN ("Terminated","TimedOut","Canceled")`

	// limit the work per sweep to four pages
	for (let pageIndex = 0; pageIndex < 4; pageIndex++) {
		let visibilityPage: VisibilityPage
		try {
			visibilityPage = await withClientDeadline(temporalClient, () =>
				temporalClient.workflowService.listWorkflowExecutions({
					namespace: temporalClient.options.namespace,
					query: visibilityQuery,
					pageSize: 50,
					nextPageToken: Buffer.from(recoveryCursor.token, "base64"),
				}),
			)
		} catch (recoveryError) {
			// retry the window from the beginning if its page token expires
			if (recoveryCursor.token) {
				await saveRedisJson({ key: recoveryCursorKey, value: recoveryCursor.start, ttlMs: 24 * HOUR_MS })
			}
			throw recoveryError
		}

		// record the outcomes before advancing the cursor
		await recordClosedWorkflows(temporalClient, visibilityPage)
		recoveryCursor.token = Buffer.from(visibilityPage.nextPageToken ?? []).toString("base64")
		await saveRedisJson({
			key: recoveryCursorKey,
			value: recoveryCursor.token ? { ...recoveryCursor } : recoveryCursor.end - 60000,
			ttlMs: 24 * HOUR_MS,
		})

		// stop after the last page
		if (!recoveryCursor.token) {
			break
		}
	}
}
