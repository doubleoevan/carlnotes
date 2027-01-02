import {
	ARCHIVE_TOO_LARGE_FAILURE_TYPE,
	INSPECTION_PODCAST_EPISODE_WORKFLOW,
	INSPECTION_WORKFLOW,
} from "@carlnotes/contracts/inspectionWork"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { saveInspectionSteps } from "@carlnotes/pipeline/inspections/inspectionMeasurements"
import { saveInspectionRecoveryMetrics } from "@carlnotes/pipeline/inspections/inspectionProgress"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { inspectionFaultRates } from "@carlnotes/server/inspectionSettings"
import { captureActivityFailure, recordOperation } from "@carlnotes/server/monitoring"
import { recordInspectionMeasurements, traceActivity } from "@carlnotes/server/monitoringTracing"
import { ApplicationFailure, CancelledFailure } from "@temporalio/activity"
import { finishWorkflow, withWorkflowTelemetryDeadline } from "./workflowOutcomes"
import type { WorkflowTimeline } from "./workflows/workflowTelemetry"
// what every queue group's Temporal Workers share: one Worker per task queue on the connection, created with the
// shutdown grace and the data converter, and what a replica starts for films

import { TEMPORAL_DATA_CONVERTER } from "@carlnotes/pipeline/temporalDataConverter"
import { isTopicVideoBackfillEnabled, topicVideoConcurrency } from "@carlnotes/server/podcastEpisodeSettings"
import { type NativeConnection, Worker, type WorkerOptions } from "@temporalio/worker"
import { readWorkerQueueGroup } from "./workerQueueGroup"

// the SDK shuts a Worker down on its own on SIGINT/SIGTERM, but gives a running activity zero time to finish
export const SHUTDOWN_GRACE_MS = 2 * 60 * 1000

// a Worker's options without its connection and shutdown grace, which every Worker shares. a Worker that runs
// workflows names its workflow file by a url of a literal path beside import.meta.url, so the inspection worker hash
// follows it like an import
export type CreateWorkerOptions = Omit<WorkerOptions, "connection" | "shutdownGraceTime" | "workflowsPath"> & {
	workflowsUrl?: URL
}

/**
 * Creates one Worker on the connection with the shutdown grace and the data converter that encrypts every payload,
 * bundling its workflow file if it has one.
 */
export function createWorker(
	connection: NativeConnection,
	{ workflowsUrl, ...workerOptions }: CreateWorkerOptions,
): Promise<Worker> {
	return Worker.create({
		connection,
		dataConverter: TEMPORAL_DATA_CONVERTER,
		sinks: {
			telemetry: {
				timeout: {
					callDuringReplay: false,
					fn(_info, activity: string) {
						captureActivityFailure(new Error("Activity timed out"), activity)
					},
				},
				finish: {
					callDuringReplay: false,
					async fn(workflowInfo, workflowTimeline: WorkflowTimeline) {
						// store elapsed steps even when the telemetry providers are disabled
						const inspectionMeasurements =
							workflowInfo.workflowType === INSPECTION_WORKFLOW
								? ((await withWorkflowTelemetryDeadline(
										saveInspectionSteps(workflowInfo.workflowId, workflowTimeline.stages),
									)) ?? undefined)
								: undefined

						// link related runs only after leaving the replayable workflow
						const outcomeDelivery = finishWorkflow(workflowInfo.runId, workflowInfo.workflowType, {
							...workflowTimeline,
							measurements: inspectionMeasurements,
							parentRunId: workflowInfo.parent?.runId,
							previousRunId: workflowInfo.continuedFromExecutionRunId,
						})
						await withWorkflowTelemetryDeadline(outcomeDelivery)
					},
				},
			},
		},
		interceptors: {
			workflowModules: workflowsUrl ? [new URL("./workflows/workflowTelemetry.ts", import.meta.url).pathname] : [],
			activity: [
				(activityContext) => ({
					inbound: {
						async execute(activityInput, executeActivity) {
							// separate attempt duration from queue wait
							const activityStartedAtMs = Date.now()
							const {
								activityType,
								workflowType,
								attempt: activityAttempt,
								currentAttemptScheduledTimestampMs,
							} = activityContext.info
							const isInspection =
								workflowType === INSPECTION_WORKFLOW || workflowType === INSPECTION_PODCAST_EPISODE_WORKFLOW
							const metrics: Record<string, number> = {}
							const executeWithMeasurements = async () => {
								try {
									return await executeActivity(activityInput)
								} catch (error) {
									// filter Inspection failures before the SDK can write them to its local log.
									const failure = isInspection ? inspectionActivityFailure(error, activityAttempt) : error
									if (!activityContext.cancellationSignal?.aborted) {
										captureActivityFailure(failure, activityType, activityAttempt)
									}
									throw failure
								} finally {
									// record numeric timings even if the activity failed.
									recordInspectionMeasurements(metrics)
								}
							}
							// record the result after leaving the activity span.
							let activityOutcome = "succeeded"
							try {
								return await traceActivity(
									activityContext.info.workflowExecution?.runId ?? activityContext.info.activityId,
									workflowType ?? "workflow",
									activityType,
									activityAttempt,
									Math.max(0, activityStartedAtMs - currentAttemptScheduledTimestampMs),
									() =>
										isInspection
											? inspectionAttempt.run(
													{
														metrics,
														rates: inspectionFaultRates(),
														signal: activityContext.cancellationSignal,
														deadline: activityStartedAtMs + activityContext.info.startToCloseTimeoutMs,
													},
													executeWithMeasurements,
												)
											: executeWithMeasurements(),
								)
							} catch (activityError) {
								activityOutcome = "failed"

								throw activityError
							} finally {
								recordOperation(activityType, activityOutcome, Date.now() - activityStartedAtMs)
								// persist observed retries even when the attempt failed.
								const input = activityInput.args[0]
								const inspectionId =
									typeof input === "string" ? input : (input as { inspectionId?: string } | null)?.inspectionId
								if (isInspection && typeof inspectionId === "string" && Object.keys(metrics).length) {
									// retry metrics separately with a stable key even if the activity was cancelled.
									const activityAttemptKey = [
										activityContext.info.workflowExecution?.runId,
										activityContext.info.activityId,
										activityAttempt,
									].join("/")
									await inspectionAttempt
										.run({ deadline: Date.now() + 2000, metrics: {}, rates: {} }, () =>
											saveInspectionRecoveryMetrics(inspectionId, metrics, activityAttemptKey),
										)
										.catch(() => undefined)
								}
							}
						},
					},
				}),
			],
		},
		...(workflowsUrl && { workflowsPath: workflowsUrl.pathname }),
		shutdownGraceTime: SHUTDOWN_GRACE_MS,
		...workerOptions,
	})
}

// aborts at this process's first SIGTERM
const workerStop = new AbortController()

/**
 * Returns the signal that aborts once this process is told to stop, for an activity that cannot finish then. A
 * container's runtime can send SIGTERM to every process, which ends the ffmpeg and the browser of a film's render.
 */
export function workerStopSignal(): AbortSignal {
	return workerStop.signal
}

/**
 * Aborts workerStopSignal at the first SIGTERM, and keeps a repeated one from ending the process while its activities
 * finish. The SDK shuts the Workers down at the first one and then stops listening. The signal arrives again if it
 * reaches every process, because `doppler run` forwards its own copy, and a SIGTERM that nothing listens for ends the
 * process at once. Call it once the Workers exist: before that nothing shuts them down, so a stop has to end the
 * process.
 */
export function listenForStopSignals(): void {
	process.on("SIGTERM", () => {
		console.info("temporal worker: got SIGTERM and is stopping")
		workerStop.abort(new Error("the worker is stopping"))
	})
}

// what a replica starts for films: whether a Worker polls the film queue, and whether the film backfill starts, with a
// Worker on the backfill's own queue
type TopicVideoStartup = {
	isTopicVideoQueuePolled: boolean
	isTopicVideoBackfillStarted: boolean
}

/**
 * Returns what a replica starts for films, read from the film settings. Dedicated groups render new films and backfills separately.
 * A worker without a group runs both. Films that are off start nothing, and a backfill concurrency of zero starts no backfill
 * and leaves the film queue polled.
 */
export function readTopicVideoStartup(): TopicVideoStartup {
	const queueGroup = readWorkerQueueGroup()
	const isRenderingTopicVideos = queueGroup === "films" || queueGroup === "all"
	return {
		isTopicVideoQueuePolled: isRenderingTopicVideos && topicVideoConcurrency() > 0,
		isTopicVideoBackfillStarted:
			(queueGroup === "film-backfill" || queueGroup === "all") && isTopicVideoBackfillEnabled(),
	}
}

// keep only the control signals that the workflow needs to schedule a retry or recognize cancellation.
function inspectionActivityFailure(error: unknown, attempt: number): Error {
	if (error instanceof CancelledFailure) {
		return new CancelledFailure("Activity cancelled")
	}
	// preserve typed failure signals without their free-form details.
	const original = error instanceof ApplicationFailure ? error : null
	const shutdown = original?.type === WORKER_SHUTDOWN_FAILURE_TYPE
	const archive = original?.type === ARCHIVE_TOO_LARGE_FAILURE_TYPE
	const type = shutdown
		? WORKER_SHUTDOWN_FAILURE_TYPE
		: archive
			? ARCHIVE_TOO_LARGE_FAILURE_TYPE
			: "InspectionActivityFailure"
	// rebuild the failure without any original message, stack or cause.
	return ApplicationFailure.create({
		type,
		message: "Activity failed",
		nonRetryable: original?.nonRetryable ?? undefined,
		nextRetryDelay: original?.nextRetryDelay ?? undefined,
		details: shutdown ? [attempt] : undefined,
	})
}
