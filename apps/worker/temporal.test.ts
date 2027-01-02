// what the worker starts: the Worker on the film queue and the film backfill at each film setting, the task queues
// each queue group polls, what runs on the Skill job queue, and how many activities the Workers on some queues have in
// progress. a stop signal that arrives twice leaves the process to finish
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import {
	INSPECTION_ENRICHMENT_TASK_QUEUE,
	INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
	INSPECTION_READ_PREVIEW_TASK_QUEUE,
	INSPECTION_TASK_QUEUE,
	INSPECTION_WORKFLOW,
	INSPECTION_WRITE_TASK_QUEUE,
} from "@carlnotes/contracts/inspectionWork"
import { TOPIC_POST_DISCUSSION_TASK_QUEUE } from "@carlnotes/contracts/podcastEpisodeWork"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { SKILL_EXTRACTION_TASK_QUEUE } from "@carlnotes/contracts/skillExtractionWork"
import {
	TOPIC_VIDEO_BACKFILL_TASK_QUEUE,
	TOPIC_VIDEO_REBUILD_TASK_QUEUE,
	TOPIC_VIDEO_TASK_QUEUE,
} from "@carlnotes/contracts/topicVideoWork"
import { SCAN_TASK_QUEUE } from "@carlnotes/pipeline/scanWorkflowClient"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { ApplicationFailure, type Context } from "@temporalio/activity"
import { type NativeConnection, Worker } from "@temporalio/worker"
import { createQueueGroupWorkers, toInFlightActivityCount } from "./temporal"
import { createWorker, readTopicVideoStartup } from "./temporalWorkers"
import type { WorkerQueueGroup } from "./workerQueueGroup"

// the film settings the tests change
const CONCURRENCY_SETTING = "TOPIC_VIDEO_CONCURRENCY"
const BACKFILL_CONCURRENCY_SETTING = "TOPIC_VIDEO_BACKFILL_CONCURRENCY"
const TOPIC_VIDEO_SETTINGS = [CONCURRENCY_SETTING, BACKFILL_CONCURRENCY_SETTING, "WORKER_QUEUE_GROUP", "WORKER_ROLE"]

// each test starts with no film setting set, and the settings are put back after it
const restoreEnvSettings = saveEnvSettings(TOPIC_VIDEO_SETTINGS)
beforeEach(() => {
	for (const topicVideoSetting of TOPIC_VIDEO_SETTINGS) {
		delete Bun.env[topicVideoSetting]
	}
})
afterEach(restoreEnvSettings)

test("with no film setting set the worker polls the film queue and starts the film backfill", () => {
	expect(readTopicVideoStartup()).toEqual({
		isTopicVideoQueuePolled: true,
		isTopicVideoBackfillStarted: true,
	})
})

// the backfill's switch turns the backfill off alone, so a new podcast episode's film still has a Worker to render it
test("a film backfill concurrency of zero starts no film backfill, and the worker still polls the film queue", () => {
	Bun.env[BACKFILL_CONCURRENCY_SETTING] = "0"
	expect(readTopicVideoStartup()).toEqual({
		isTopicVideoQueuePolled: true,
		isTopicVideoBackfillStarted: false,
	})
})

// films that are off start nothing, whatever the backfill concurrency
test("a film concurrency of zero polls no film queue and starts no film backfill", () => {
	Bun.env[CONCURRENCY_SETTING] = "0"
	Bun.env[BACKFILL_CONCURRENCY_SETTING] = "3"
	expect(readTopicVideoStartup()).toEqual({
		isTopicVideoQueuePolled: false,
		isTopicVideoBackfillStarted: false,
	})
})

test("the main and inspections queue groups leave film polling to the isolated films queue group", () => {
	for (const queueGroup of ["main", "inspections"]) {
		Bun.env.WORKER_QUEUE_GROUP = queueGroup
		expect(readTopicVideoStartup()).toEqual({ isTopicVideoQueuePolled: false, isTopicVideoBackfillStarted: false })
	}
	// Keep new films independent of the backfill switch.
	Bun.env.WORKER_QUEUE_GROUP = "films"
	expect(readTopicVideoStartup()).toEqual({ isTopicVideoQueuePolled: true, isTopicVideoBackfillStarted: false })
	Bun.env.WORKER_QUEUE_GROUP = "film-backfill"
	expect(readTopicVideoStartup()).toEqual({ isTopicVideoQueuePolled: false, isTopicVideoBackfillStarted: true })
	Bun.env[BACKFILL_CONCURRENCY_SETTING] = "0"
	expect(readTopicVideoStartup()).toEqual({ isTopicVideoQueuePolled: false, isTopicVideoBackfillStarted: false })
})

// main keeps an Inspection's short writes, and an inspection replica polls the inspection and read preview queues
test("each queue group polls only its own task queues, and a worker with no queue group polls every queue", async () => {
	// each group's task queues, with films and its backfill on
	const readQueueGroupTaskQueues = async (queueGroup: WorkerQueueGroup): Promise<string[]> => {
		const topicVideoStartup = {
			isTopicVideoQueuePolled: queueGroup === "films" || queueGroup === "all",
			isTopicVideoBackfillStarted: queueGroup === "film-backfill" || queueGroup === "all",
		}
		const workerOptionsList = await createQueueGroupWorkers({
			queueGroup,
			topicVideoStartup,
			createWorker: (workerOptions) => workerOptions,
		})
		return workerOptionsList.map(({ taskQueue }) => taskQueue)
	}
	const topicVideoTaskQueues = [TOPIC_VIDEO_TASK_QUEUE, TOPIC_VIDEO_REBUILD_TASK_QUEUE, TOPIC_VIDEO_BACKFILL_TASK_QUEUE]

	// main polls the scans and the short writes, and no film or inspection queue
	const mainTaskQueues = await readQueueGroupTaskQueues("main")
	expect(mainTaskQueues).toContain(SCAN_TASK_QUEUE)
	expect(mainTaskQueues).toContain(INSPECTION_WRITE_TASK_QUEUE)
	expect(mainTaskQueues).toContain(INSPECTION_ENRICHMENT_TASK_QUEUE)
	expect(mainTaskQueues).toContain(TOPIC_POST_DISCUSSION_TASK_QUEUE)
	expect(mainTaskQueues).not.toContain(INSPECTION_TASK_QUEUE)
	expect(mainTaskQueues.filter((taskQueue) => topicVideoTaskQueues.includes(taskQueue))).toEqual([])

	// films and inspections poll their own queues alone, and a worker with no queue group polls every queue
	expect(await readQueueGroupTaskQueues("films")).toEqual([TOPIC_VIDEO_TASK_QUEUE, TOPIC_VIDEO_REBUILD_TASK_QUEUE])
	expect(await readQueueGroupTaskQueues("film-backfill")).toEqual([TOPIC_VIDEO_BACKFILL_TASK_QUEUE])
	expect(await readQueueGroupTaskQueues("inspections")).toEqual([
		INSPECTION_TASK_QUEUE,
		INSPECTION_READ_PREVIEW_TASK_QUEUE,
		INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
	])
	expect(await readQueueGroupTaskQueues("all")).toEqual([
		...mainTaskQueues,
		...topicVideoTaskQueues,
		INSPECTION_TASK_QUEUE,
		INSPECTION_READ_PREVIEW_TASK_QUEUE,
		INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
	])
})

// a Skill job's workflow waits on its own queue, so a Worker without the workflow's bundle would leave every job waiting
test("a main worker runs a Skill job's workflow and activity on the Skill job queue", async () => {
	const workerOptionsList = await createQueueGroupWorkers({
		queueGroup: "main",
		topicVideoStartup: { isTopicVideoQueuePolled: false, isTopicVideoBackfillStarted: false },
		createWorker: (workerOptions) => workerOptions,
	})
	const skillJobWorkerOptions = workerOptionsList.find(({ taskQueue }) => taskQueue === SKILL_EXTRACTION_TASK_QUEUE)
	expect(skillJobWorkerOptions?.workflowsUrl?.pathname).toEndWith("/workflows/topicMemories.ts")
	expect(Object.keys(skillJobWorkerOptions?.activities ?? {})).toEqual(["extractSkillEntriesActivity"])
})

// a render that waits for a film slot has already been taken by its Worker, so it counts as demand
test("the activities in progress are summed over the Workers on the asked queues alone", () => {
	const toWorker = (taskQueue: string, numInFlightActivities: number): never =>
		({ options: { taskQueue }, getStatus: () => ({ numInFlightActivities }) }) as never
	const workers = [toWorker("episode-videos", 2), toWorker("episode-video-backfill", 1), toWorker("topic-scans", 5)]
	expect(toInFlightActivityCount(workers, ["episode-videos", "episode-video-backfill"])).toBe(3)
	expect(toInFlightActivityCount(workers, ["topic-scans"])).toBe(5)
	expect(toInFlightActivityCount(workers, ["episode-video-rebuilds"])).toBe(0)
})

test("Inspection activity failures hide provider text before reaching the SDK logger and retain shutdown semantics", async () => {
	// Inspect the production inbound wrapper without connecting a worker.
	const createWorkerSpy = spyOn(Worker, "create").mockRejectedValue(new Error("captured"))
	try {
		await expect(createWorker({} as NativeConnection, { taskQueue: INSPECTION_TASK_QUEUE })).rejects.toThrow("captured")
		const createActivityInterceptors = createWorkerSpy.mock.calls[0]?.[0]?.interceptors?.activity?.[0]
		if (!createActivityInterceptors) {
			throw new Error("Missing activity interceptor")
		}
		const activityInfo = {
			workflowType: INSPECTION_WORKFLOW,
			activityType: "findInspectionFindingsActivity",
			attempt: 2,
			startToCloseTimeoutMs: 1000,
			currentAttemptScheduledTimestampMs: Date.now(),
		}
		const activityContext = { info: activityInfo, cancellationSignal: new AbortController().signal } as Context
		const executeActivity = createActivityInterceptors(activityContext).inbound?.execute
		if (!executeActivity) {
			throw new Error("Missing activity handler")
		}
		// model raw exception text and an unsafe nested cause without transmitting them.
		const privateErrorText = "private-org/private-repo/path.ts prompt fixture-secret"
		const failure = ApplicationFailure.create({
			message: privateErrorText,
			type: WORKER_SHUTDOWN_FAILURE_TYPE,
			nonRetryable: true,
			details: [2, privateErrorText],
			cause: new Error(privateErrorText),
		})
		const caught = await executeActivity({ args: [], headers: {} }, async () => {
			throw failure
		}).catch((error: unknown) => error)
		// keep the safe attempt number and drop every private detail.
		expect(caught).toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE, nonRetryable: true, details: [2] })
		expect(Bun.inspect(caught)).not.toContain(privateErrorText)
	} finally {
		createWorkerSpy.mockRestore()
	}
})

// the SDK listens for SIGTERM until the first one, so this runs in a process of its own
test("a repeated SIGTERM does not end a worker process whose activities still run", async () => {
	// a process with the SDK's listeners and the worker's own. its work ends half a second after the stop aborts the
	// signal that the activities read, and then it exits with 0. without a stop it exits with 1
	const workerScript = `
		import { Runtime } from "@temporalio/worker"
		import { listenForStopSignals, workerStopSignal } from "./temporalWorkers"
		Runtime.instance()
		listenForStopSignals()
		workerStopSignal().addEventListener("abort", () => setTimeout(() => process.exit(0), 500))
		setTimeout(() => process.exit(1), 15_000)
		console.log("work started")
	`
	const workerProcess = Bun.spawn([process.execPath, "-e", workerScript], {
		cwd: import.meta.dir,
		stdout: "pipe",
		stderr: "ignore",
	})

	// send a second stop signal once the SDK has taken the first and stopped listening
	const outputReader = workerProcess.stdout.getReader()
	const startOutput = new TextDecoder().decode((await outputReader.read()).value)
	expect(startOutput).toContain("work started")
	workerProcess.kill("SIGTERM")
	await Bun.sleep(50)
	workerProcess.kill("SIGTERM")

	// the work finishes, and the process exits by itself
	expect(await workerProcess.exited).toBe(0)
}, 20_000)
