// what the worker starts: the Worker on the film queue and the film backfill at each film setting, the task queues
// each queue group polls, and how many activities the Workers on some queues have in progress
import { afterEach, beforeEach, expect, test } from "bun:test"
import { INSPECTION_TASK_QUEUE, INSPECTION_WRITE_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
import {
	TOPIC_VIDEO_BACKFILL_TASK_QUEUE,
	TOPIC_VIDEO_REBUILD_TASK_QUEUE,
	TOPIC_VIDEO_TASK_QUEUE,
} from "@carlnotes/contracts/topicVideoWork"
import { SCAN_TASK_QUEUE } from "@carlnotes/pipeline/scanWorkflowClient"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { createQueueGroupWorkers, toInFlightActivityCount } from "./temporal"
import { readTopicVideoStartup } from "./temporalWorkers"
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
	Bun.env.WORKER_QUEUE_GROUP = "films"
	expect(readTopicVideoStartup().isTopicVideoQueuePolled).toBe(true)
})

// main keeps an Inspection's short writes, and an inspection replica polls the inspection queue alone
test("each queue group polls only its own task queues, and a worker with no queue group polls every queue", async () => {
	// each group's task queues, with films and its backfill on
	const readQueueGroupTaskQueues = async (queueGroup: WorkerQueueGroup): Promise<string[]> => {
		const topicVideoStartup = {
			isTopicVideoQueuePolled: queueGroup === "films" || queueGroup === "all",
			isTopicVideoBackfillStarted: queueGroup === "films" || queueGroup === "all",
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
	expect(mainTaskQueues).not.toContain(INSPECTION_TASK_QUEUE)
	expect(mainTaskQueues.filter((taskQueue) => topicVideoTaskQueues.includes(taskQueue))).toEqual([])

	// films and inspections poll their own queues alone, and a worker with no queue group polls every queue
	expect(await readQueueGroupTaskQueues("films")).toEqual(topicVideoTaskQueues)
	expect(await readQueueGroupTaskQueues("inspections")).toEqual([INSPECTION_TASK_QUEUE])
	expect(await readQueueGroupTaskQueues("all")).toEqual([
		...mainTaskQueues,
		...topicVideoTaskQueues,
		INSPECTION_TASK_QUEUE,
	])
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
