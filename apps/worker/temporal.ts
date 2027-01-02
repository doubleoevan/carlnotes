// the Temporal worker process

import { readPoolGauges, sizeConnectionPool } from "@carlnotes/db"
import { shutdownTelemetry, startTelemetry } from "@carlnotes/models/telemetry"
import { shutdownAnalytics } from "@carlnotes/server/analytics"
import { waitForPendingPurgeRetries } from "@carlnotes/server/edgePurge"
import { inspectionFaultRates } from "@carlnotes/server/inspectionSettings"
import { exitOnFatalError, shutdownMonitoring, startMonitoring } from "@carlnotes/server/monitoring"
import { validatePersonalSourcesEmailSettings } from "@carlnotes/server/personalSourcesSettings"
import { runWithRetries } from "@carlnotes/server/retry"
import { startRuntimeGauges } from "@carlnotes/server/runtimeGauges"
import { NativeConnection, type Worker } from "@temporalio/worker"
import { readInspectionWorkerHash } from "./inspectionWorkerHash"
import { type CreateWorkerOptions, createWorker, listenForStopSignals, readTopicVideoStartup } from "./temporalWorkers"
import { type InspectionWorkerVersion, serveDemandGauges } from "./workerDemand"
import { readWorkerExtraGauges } from "./workerGauges"
import { readWorkerQueueGroup, type WorkerQueueGroup } from "./workerQueueGroup"

// how often and how long to keep retrying the first connection
const CONNECT_RETRY_DELAY_MS = 3 * 1000
const CONNECT_ATTEMPTS = 20

// whether the workers have started polling their queues, which tells a startup failure from a stopped worker
let hasStartedPolling = false

// connect to Temporal, retrying while its server is still starting. after a reboot this worker and the
// dockerized server race. the last attempt's failure lets the process exit
function connectWithRetry(): Promise<NativeConnection> {
	return runWithRetries({
		attempts: CONNECT_ATTEMPTS,
		delayMs: CONNECT_RETRY_DELAY_MS,
		runAttempt: () => NativeConnection.connect({ address: Bun.env.TEMPORAL_ADDRESS }),
		onRetry: (attempt) =>
			console.warn(`temporal not reachable yet (attempt ${attempt}/${CONNECT_ATTEMPTS}), retrying…`),
	})
}

// connect to Temporal, build a worker per queue, and poll until the process stops
async function run(): Promise<void> {
	// A disabled film replica can pass its deployment health check without opening database or queue connections.
	const queueGroup = readWorkerQueueGroup()
	const topicVideoStartup = readTopicVideoStartup()
	if (
		(queueGroup === "films" && !topicVideoStartup.isTopicVideoQueuePolled) ||
		(queueGroup === "film-backfill" && !topicVideoStartup.isTopicVideoBackfillStarted)
	) {
		// Leave disabled services idle without starting an empty worker group.
		console.info("Film worker idle while its queue is disabled")
		for (;;) {
			await Bun.sleep(86_400_000)
		}
	}

	// monitoring, then tracing for this worker's model calls, in that order so Langfuse keeps its own provider beside Sentry's.
	// both do nothing without their keys. then size the connection pool from the database: a worker that runs Scans
	// takes two pool shares, and a film or inspection replica one
	inspectionFaultRates()
	startMonitoring()
	startTelemetry()
	const isMainGroup = queueGroup === "main" || queueGroup === "all"
	if (isMainGroup) {
		validatePersonalSourcesEmailSettings()
	}
	await sizeConnectionPool(isMainGroup ? 2 : 1)

	// an inspection replica computes the hash of what it runs before it polls
	const inspectionWorkerVersion = readInspectionWorkerVersion(queueGroup)

	// a Worker polls exactly one queue and takes one workflowsPath. each queue group's Workers load only in its group,
	// so a replica never loads another group's activities
	const connection = await connectWithRetry()
	const workers = await Promise.all(
		await createQueueGroupWorkers({
			queueGroup,
			topicVideoStartup,
			createWorker: (workerOptions) => createWorker(connection, workerOptions),
		}),
	)
	console.info(
		`temporal worker started: ${queueGroup} queue group, ${workers.length} Workers` +
			(inspectionWorkerVersion ? `, inspection worker hash ${inspectionWorkerVersion.hash}` : ""),
	)

	// log the pool, the event loop delay, each gauged queue, and Redis once a minute, and warn on a backed-up queue or a
	// Redis connection that is down. it starts after the workflow bundles build, so building them never reads as a stall
	startRuntimeGauges({ processName: "worker", readPoolGauges, readExtraGauges: readWorkerExtraGauges })

	// serve this replica's demand for the platform's autoscaling: what its Workers have in progress on a gauge's queues,
	// and its share of the backlog
	const stopServingDemandGauges = serveDemandGauges({
		queueGroup,
		readInFlightCount: (taskQueues) => toInFlightActivityCount(workers, taskQueues),
		inspectionWorkerVersion,
	})

	// any worker stopping ends the process. once the workers poll, the film backfill starts or joins without a wait,
	// unless the backfill is off
	hasStartedPolling = true
	if (topicVideoStartup.isTopicVideoBackfillStarted) {
		const { startTopicVideoBackfill } = await import("./topicVideoWorkers")
		startTopicVideoBackfill()
	}

	// run every worker until the first one stops, and let a stop signal that arrives again change nothing
	listenForStopSignals()
	const runningWorkers = workers.map((worker) => worker.run())
	try {
		await Promise.race(runningWorkers)
	} finally {
		// the other workers still polling on the shared connection are stopped before that connection closes
		for (const worker of workers) {
			try {
				worker.shutdown()
			} catch {}
		}

		// drain every worker and the rate-limited edge purges' retries before the connection and everything they report
		// go away
		await Promise.allSettled(runningWorkers)
		await waitForPendingPurgeRetries()

		// stop the gauges, close the connection, and flush what the process reports
		stopServingDemandGauges()
		await connection.close()
		await shutdownTelemetry()
		await shutdownAnalytics()
		await shutdownMonitoring()
	}
}

/**
 * Creates the Workers of a queue group through the create function, each group's from its own module: main's, the
 * film Workers if the replica renders films, and the inspection Worker. A worker with no queue group runs all three.
 */
export async function createQueueGroupWorkers<CreatedWorker>({
	queueGroup,
	topicVideoStartup: { isTopicVideoQueuePolled, isTopicVideoBackfillStarted },
	createWorker,
}: {
	queueGroup: WorkerQueueGroup
	topicVideoStartup: ReturnType<typeof readTopicVideoStartup>
	createWorker: (workerOptions: CreateWorkerOptions) => CreatedWorker
}): Promise<CreatedWorker[]> {
	// each group's module, loaded by a dynamic import that the inspection worker hash does not follow
	const isMainGroup = queueGroup === "main" || queueGroup === "all"
	const isInspectionGroup = queueGroup === "inspections" || queueGroup === "all"
	const [mainWorkers, topicVideoWorkers, inspectionWorkers] = await Promise.all([
		isMainGroup ? import("./mainWorkers").then(({ createMainWorkers }) => createMainWorkers(createWorker)) : [],
		isTopicVideoQueuePolled || isTopicVideoBackfillStarted
			? import("./topicVideoWorkers").then(({ createTopicVideoWorkers }) =>
					createTopicVideoWorkers(createWorker, { isTopicVideoQueuePolled, isTopicVideoBackfillStarted }),
				)
			: [],
		isInspectionGroup
			? import("./inspectionWorkers").then(({ createInspectionWorkers }) => createInspectionWorkers(createWorker))
			: [],
	])
	return [...mainWorkers, ...topicVideoWorkers, ...inspectionWorkers]
}

// the inspection worker hash and the deployed commit that an inspection replica serves, and none for another group
function readInspectionWorkerVersion(queueGroup: WorkerQueueGroup): InspectionWorkerVersion | undefined {
	if (queueGroup !== "inspections") {
		return undefined
	}
	return { hash: readInspectionWorkerHash(), commit: Bun.env.NF_DEPLOYMENT_SHA || null }
}

/**
 * Returns how many activities the Workers on some task queues have in progress. A render that waits for a film slot
 * counts, because its Worker has already taken the task.
 */
export function toInFlightActivityCount(
	workers: Pick<Worker, "options" | "getStatus">[],
	taskQueues: string[],
): number {
	return workers
		.filter((worker) => taskQueues.includes(worker.options.taskQueue))
		.reduce((inFlightCount, worker) => inFlightCount + worker.getStatus().numInFlightActivities, 0)
}

// start the worker if this file is run as the process's entry point. report a worker failure under startup before
// polling and under worker after. exit once the report sends
if (import.meta.main) {
	run().catch((error: unknown) =>
		exitOnFatalError({ error, stage: hasStartedPolling ? "worker" : "startup", message: "temporal worker failed" }),
	)
}
