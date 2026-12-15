import { INSPECTION_WORKFLOW } from "@carlnotes/contracts/inspectionWork"
import { saveInspectionSteps } from "@carlnotes/pipeline/inspections/inspectionMeasurements"
import { recordOperation } from "@carlnotes/server/monitoring"
import { traceActivity } from "@carlnotes/server/monitoringTracing"
import { finishWorkflow, withWorkflowTelemetryDeadline } from "./workflowOutcomes"
import type { WorkflowTimeline } from "./workflows/workflowTelemetry"
// what every queue group's Temporal Workers share: one Worker per task queue on the connection, created with the
// shutdown grace and the data converter, and what a replica starts for films

import { TEMPORAL_DATA_CONVERTER } from "@carlnotes/pipeline/temporalDataConverter"
import { isTopicVideoBackfillEnabled, topicVideoConcurrency } from "@carlnotes/server/podcastEpisodeSettings"
import { type NativeConnection, Worker, type WorkerOptions } from "@temporalio/worker"
import { readWorkerQueueGroup } from "./workerQueueGroup"

// the SDK shuts a Worker down on its own on SIGINT/SIGTERM, but gives a running activity zero time to finish
const SHUTDOWN_GRACE_MS = 2 * 60 * 1000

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
							let activityOutcome = "succeeded"
							try {
								return await traceActivity(
									activityContext.info.workflowExecution?.runId ?? activityContext.info.activityId,
									workflowType ?? "workflow",
									activityType,
									activityAttempt,
									Math.max(0, activityStartedAtMs - currentAttemptScheduledTimestampMs),
									() => executeActivity(activityInput),
								)
							} catch (activityError) {
								activityOutcome = "failed"
								throw activityError
							} finally {
								recordOperation(activityType, activityOutcome, Date.now() - activityStartedAtMs)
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

// what a replica starts for films: whether a Worker polls the film queue, and whether the film backfill starts, with a
// Worker on the backfill's own queue
type TopicVideoStartup = {
	isTopicVideoQueuePolled: boolean
	isTopicVideoBackfillStarted: boolean
}

/**
 * Returns what a replica starts for films, read from the film settings. Only the films queue group and a worker with
 * no queue group render films. Films that are off start nothing, and a backfill concurrency of zero starts no backfill
 * and leaves the film queue polled.
 */
export function readTopicVideoStartup(): TopicVideoStartup {
	const queueGroup = readWorkerQueueGroup()
	const isRenderingTopicVideos = queueGroup === "films" || queueGroup === "all"
	return {
		isTopicVideoQueuePolled: isRenderingTopicVideos && topicVideoConcurrency() > 0,
		isTopicVideoBackfillStarted: isRenderingTopicVideos && isTopicVideoBackfillEnabled(),
	}
}
