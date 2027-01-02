// checks the queues that a Scan runs on, and that Scans start the explainer Topic Post of their Topic once.
// a manual Scan has slots that no scheduled Scan takes, and a Scan runs its stages on the queue of its workflow
import { afterAll, beforeAll, expect, test } from "bun:test"
import { TOPIC_POST_TASK_QUEUE } from "@carlnotes/contracts/topicPostWork"
import { SCAN_TASK_QUEUE, SCHEDULED_SCAN_TASK_QUEUE, toScanTaskQueue } from "@carlnotes/pipeline/scanWorkflowClient"
import type { TestWorkflowEnvironment } from "@temporalio/testing"
import { SCAN_CLOSING_TASK_QUEUE } from "./runTopicScan"
import {
	createWorkflowTestEnvironment,
	runTestWorkflow,
	runWithTestWorkers,
	type WorkflowTestWorker,
} from "./workflowTestFixtures"

let testEnvironment: TestWorkflowEnvironment
beforeAll(async () => {
	testEnvironment = await createWorkflowTestEnvironment()
}, 120_000)
afterAll(async () => {
	await testEnvironment?.teardown()
})

// a started Scan's workflow, which a test waits on
type ScanRun = Awaited<ReturnType<TestWorkflowEnvironment["client"]["workflow"]["start"]>>

// the Scan workflows file that both scan Workers load
const SCAN_WORKFLOWS_PATH = new URL("./runTopicScan.ts", import.meta.url).pathname

// a scan Worker on one queue, whose stages record the queue they ran on.
// its ingest waits for the given release and then fails, so the Scan starts no podcast episode or topic memory child
function toScanWorker(
	taskQueue: string,
	events: string[],
	{
		whenIngestReleased = Promise.resolve(),
		isExplainerTopicPostDue,
		...workerOptions
	}: Partial<WorkflowTestWorker> & {
		whenIngestReleased?: Promise<void>
		isExplainerTopicPostDue?: boolean
	} = {},
): WorkflowTestWorker {
	return {
		taskQueue,
		workflowsPath: SCAN_WORKFLOWS_PATH,
		...workerOptions,
		activities: {
			ingestForScan: async (scanId: string) => {
				events.push(`${taskQueue} ingest ${scanId}`)
				await whenIngestReleased
				return { status: "failed", budget: {}, isExplainerTopicPostDue }
			},
			reviewForScan: async (scanId: string) => {
				events.push(`${taskQueue} review ${scanId}`)
				return { budget: {} }
			},
		},
	}
}

// the Worker of the closing queue, which records each Scan it closes
function toClosingWorker(events: string[]): WorkflowTestWorker {
	return {
		taskQueue: SCAN_CLOSING_TASK_QUEUE,
		activities: {
			finishScan: async (scanId: string) => {
				events.push(`closed ${scanId}`)
			},
		},
	}
}

test("stopping a Scan during an X reset closes it without retrying the Source", async () => {
	// Let the first activity return a reset well past the test deadline.
	const events: string[] = []
	const worker = toScanWorker(SCAN_TASK_QUEUE, events)
	worker.activities = {
		ingestForScan: async () => ({ budget: {}, xRetries: [{ sourceId: "x", retryAt: Date.now() + 60000 }] }),
		retryXSourceForScan: async () => events.push("retried"),
	}
	const closing = { taskQueue: SCAN_CLOSING_TASK_QUEUE, activities: { stopScan: async () => events.push("stopped") } }
	// Cancel only once the durable timer is visible in history.
	await runWithTestWorkers(testEnvironment, [worker, closing], async () => {
		const workflow = await testEnvironment.client.workflow.start("runTopicScanWorkflow", {
			taskQueue: SCAN_TASK_QUEUE,
			workflowId: crypto.randomUUID(),
			args: ["stop", "topic", "owner", "manual"],
		})
		while (!(await workflow.fetchHistory()).events?.some((event) => event.timerStartedEventAttributes)) {
			await Bun.sleep(20)
		}
		// Stop the timer before the workflow can claim another slot.
		await workflow.cancel()
		await workflow.result()
	})
	expect(events).toEqual(["stopped"])
}, 30000)

test("a manual Scan runs to its end while scheduled Scans hold and wait for the scheduled queue's only slot", async () => {
	// a scheduled Worker with one activity slot, whose ingest holds the slot until the test releases it
	const events: string[] = []
	const { promise: whenIngestReleased, resolve: releaseIngest } = Promise.withResolvers<void>()
	const workers = [
		toScanWorker(SCAN_TASK_QUEUE, events),
		toScanWorker(SCHEDULED_SCAN_TASK_QUEUE, events, { whenIngestReleased, maxConcurrentActivityTaskExecutions: 1 }),
		toClosingWorker(events),
	]
	const { workflow } = testEnvironment.client
	const startScan = (scanId: string, trigger: "manual" | "scheduled"): Promise<ScanRun> =>
		workflow.start("runTopicScanWorkflow", {
			taskQueue: toScanTaskQueue(trigger),
			workflowId: `scan-${scanId}-${crypto.randomUUID()}`,
			args: [scanId, `topic-${scanId}`, "owner-1", trigger],
		})

	const eventsAtManualEnd = await runWithTestWorkers(testEnvironment, workers, async () => {
		// two scheduled Scans: one takes the slot, and the other waits behind it
		const scheduledScans = await Promise.all([
			startScan("scheduled-a", "scheduled"),
			startScan("scheduled-b", "scheduled"),
		])
		while (!events.some((event) => event.startsWith(`${SCHEDULED_SCAN_TASK_QUEUE} ingest`))) {
			await Bun.sleep(20)
		}

		// the manual Scan starts after them and ends before either scheduled ingest does
		const manualScan = await startScan("manual", "manual")
		await manualScan.result()
		const eventsSoFar = [...events]

		// free the slot, so both scheduled Scans end
		releaseIngest()
		await Promise.all(scheduledScans.map((scheduledScan) => scheduledScan.result()))
		return eventsSoFar
	})

	// the manual Scan's stages ran on the Scan queue, in order, and it closed
	const manualEvents = eventsAtManualEnd.filter((event) => event.endsWith(" manual"))
	expect(manualEvents).toEqual([
		`${SCAN_TASK_QUEUE} ingest manual`,
		`${SCAN_TASK_QUEUE} review manual`,
		"closed manual",
	])

	// by then one scheduled ingest held the slot, and nothing else of a scheduled Scan had run
	const scheduledEventsAtManualEnd = eventsAtManualEnd.filter((event) => !event.endsWith(" manual"))
	expect(scheduledEventsAtManualEnd).toHaveLength(1)
	expect(scheduledEventsAtManualEnd[0]).toStartWith(`${SCHEDULED_SCAN_TASK_QUEUE} ingest scheduled-`)

	// every stage of both scheduled Scans ran on the scheduled queue, and both closed
	const scheduledEvents = events.filter((event) => !event.endsWith(" manual"))
	expect(scheduledEvents.filter((event) => event.startsWith(SCHEDULED_SCAN_TASK_QUEUE))).toHaveLength(4)
	expect(scheduledEvents.filter((event) => event.startsWith("closed"))).toHaveLength(2)
	expect(scheduledEvents).toHaveLength(6)
}, 30_000)

// a workflow that an older worker started on the Scan queue is still open when the new worker takes over
test("a scheduled Scan that started on the Scan queue runs its stages there", async () => {
	const events: string[] = []
	const result = await runTestWorkflow({
		testEnvironment,
		workflowName: "runTopicScanWorkflow",
		workflowArgs: ["scheduled-before", "topic-1", "owner-1", "scheduled"],
		taskQueue: SCAN_TASK_QUEUE,
		workers: [
			toScanWorker(SCAN_TASK_QUEUE, events),
			toScanWorker(SCHEDULED_SCAN_TASK_QUEUE, events),
			toClosingWorker(events),
		],
	})
	expect(result).toBeUndefined()
	expect(events).toEqual([
		`${SCAN_TASK_QUEUE} ingest scheduled-before`,
		`${SCAN_TASK_QUEUE} review scheduled-before`,
		"closed scheduled-before",
	])
}, 30_000)

test("two Scans of one Topic start its explainer Topic Post once, and neither Scan waits for it", async () => {
	// keep the save of the explainer Topic Post open until both Scans have ended
	const workerEvents: string[] = []
	const { promise: whenTopicPostReleased, resolve: releaseTopicPost } = Promise.withResolvers<void>()
	const topicPostWorker: WorkflowTestWorker = {
		taskQueue: TOPIC_POST_TASK_QUEUE,
		workflowsPath: new URL("./publishTopicPost.ts", import.meta.url).pathname,
		activities: {
			saveExplainerTopicPost: async (topicId: string) => {
				workerEvents.push(`saved for ${topicId}`)
				await whenTopicPostReleased
				return "post-1"
			},
			writeTopicPostSummary: async (topicPostId: string) => {
				workerEvents.push(`summary of ${topicPostId}`)
			},
		},
	}

	// run both Scans to their end, and then let the explainer Topic Post's workflow end too
	const { workflow } = testEnvironment.client
	const testWorkers = [
		toScanWorker(SCAN_TASK_QUEUE, workerEvents, { isExplainerTopicPostDue: true }),
		toClosingWorker(workerEvents),
		topicPostWorker,
	]
	await runWithTestWorkers(testEnvironment, testWorkers, async () => {
		for (const scanId of ["first", "second"]) {
			await workflow.execute("runTopicScanWorkflow", {
				taskQueue: SCAN_TASK_QUEUE,
				workflowId: `scan-${scanId}-${crypto.randomUUID()}`,
				args: [scanId, "topic-skill", "owner-1", "manual"],
			})
		}

		// expect both Scans to have closed before the explainer Topic Post gets its summary
		expect(workerEvents).toContain("closed second")
		expect(workerEvents).not.toContain("summary of post-1")
		releaseTopicPost()
		await workflow.getHandle("explainer-topic-post-topic-skill").result()
	})

	// expect one save for both Scans, and the summary after it
	expect(workerEvents.filter((workerEvent) => workerEvent.startsWith("saved for"))).toEqual(["saved for topic-skill"])
	expect(workerEvents.at(-1)).toBe("summary of post-1")
}, 30_000)

test("a Scan ends as usual if the workflow of its explainer Topic Post can't start", async () => {
	const workerEvents: string[] = []
	const interceptorPath = new URL("./failingChildStartTestFixtures.ts", import.meta.url).pathname
	const runTestWorkflowResult = await runTestWorkflow({
		testEnvironment,
		workflowName: "runTopicScanWorkflow",
		workflowArgs: ["unstarted", "topic-unstarted", "owner-1", "manual"],
		taskQueue: SCAN_TASK_QUEUE,
		workers: [
			toScanWorker(SCAN_TASK_QUEUE, workerEvents, {
				isExplainerTopicPostDue: true,
				interceptors: { workflowModules: [interceptorPath] },
			}),
			toClosingWorker(workerEvents),
		],
	})
	expect(runTestWorkflowResult).toBeUndefined()
	expect(workerEvents).toEqual([
		`${SCAN_TASK_QUEUE} ingest unstarted`,
		`${SCAN_TASK_QUEUE} review unstarted`,
		"closed unstarted",
	])

	// expect no workflow of the explainer Topic Post, so that the Topic's next Scan can start one
	const unstartedWorkflowHandle = testEnvironment.client.workflow.getHandle("explainer-topic-post-topic-unstarted")
	await expect(unstartedWorkflowHandle.describe()).rejects.toThrow("not found")
}, 30_000)

test("a manual overage retries on the closing queue without repeating the Scan", async () => {
	const events: string[] = []
	const closing = toClosingWorker(events)
	let attempts = 0
	// Simulate one retryable provider failure.
	const reportManualScanOverage = async (scanId: string) => {
		events.push(`meter ${scanId}`)
		if (++attempts === 1) {
			throw new Error("provider temporarily unavailable")
		}
	}

	// Fail one attempt after the normal closing write.
	await runTestWorkflow({
		testEnvironment,
		workflowName: "runTopicScanWorkflow",
		// Pass the saved overage decision with this manual Scan.
		workflowArgs: ["extra", "topic-1", "owner-1", "manual", true],
		taskQueue: SCAN_TASK_QUEUE,
		workers: [
			toScanWorker(SCAN_TASK_QUEUE, events),
			{ ...closing, activities: { ...closing.activities, reportManualScanOverage } },
		],
	})
	// Verify both attempts belong to one completed Scan.
	expect(events).toEqual([
		`${SCAN_TASK_QUEUE} ingest extra`,
		`${SCAN_TASK_QUEUE} review extra`,
		"closed extra",
		"meter extra",
		"meter extra",
	])
}, 30000)

test("the trigger picks the queue that a Scan's workflow starts on", () => {
	expect(toScanTaskQueue("scheduled")).toBe("topic-scans-scheduled")
	expect(toScanTaskQueue("manual")).toBe("topic-scans")
	expect(toScanTaskQueue("creation")).toBe("topic-scans")
})
