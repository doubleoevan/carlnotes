// the workflow of a Skill job, on a test server of its own: over several runs, started twice, and on limited slots
import { afterAll, beforeAll, expect, test } from "bun:test"
import {
	SKILL_EXTRACTION_TASK_QUEUE,
	SKILL_EXTRACTION_WORKFLOW,
	toSkillExtractionWorkflowId,
} from "@carlnotes/contracts/skillExtractionWork"
import { TOPIC_MEMORY_TASK_QUEUE } from "@carlnotes/contracts/topicMemoryWork"
import { SCAN_TASK_QUEUE } from "@carlnotes/pipeline/scanWorkflowClient"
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

// how many Skill jobs the test's worker runs at once
const SKILL_JOB_SLOT_COUNT = 3

// the workers of the Journal's queue and of the Skill job queue, each with its own activity
function toSkillJobWorkers(
	extractSkillEntries: (skillExtractionId: string) => Promise<boolean>,
	updateTopicMemories: (scanId: string) => Promise<void> = async () => {},
): WorkflowTestWorker[] {
	const workflowsPath = new URL("./topicMemories.ts", import.meta.url).pathname
	return [
		{
			taskQueue: TOPIC_MEMORY_TASK_QUEUE,
			workflowsPath,
			activities: { updateTopicMemoriesActivity: updateTopicMemories },
			maxConcurrentActivityTaskExecutions: 1,
		},
		{
			taskQueue: SKILL_EXTRACTION_TASK_QUEUE,
			workflowsPath,
			activities: { extractSkillEntriesActivity: extractSkillEntries },
			maxConcurrentActivityTaskExecutions: SKILL_JOB_SLOT_COUNT,
		},
	]
}

// start a job's workflow under its shared id, as the sweep and a save do
function startSkillJob(skillExtractionId: string, taskQueue: string = SKILL_EXTRACTION_TASK_QUEUE) {
	return testEnvironment.client.workflow.start(SKILL_EXTRACTION_WORKFLOW, {
		taskQueue,
		workflowId: toSkillExtractionWorkflowId(skillExtractionId),
		args: [skillExtractionId],
	})
}

test("a job goes on over several runs until no section is left", async () => {
	// two runs leave sections, and the third reads the last one
	const skillExtractionIdByRun: string[] = []
	const workers = toSkillJobWorkers(async (skillExtractionId) => {
		skillExtractionIdByRun.push(skillExtractionId)
		return skillExtractionIdByRun.length < 3
	})
	await runWithTestWorkers(testEnvironment, workers, async () => (await startSkillJob("guide:v1:hono")).result())
	expect(skillExtractionIdByRun).toEqual(["guide:v1:hono", "guide:v1:hono", "guide:v1:hono"])
}, 30_000)

test("a job that a Scan started on the Journal's queue before the deploy runs on the Skill job queue", async () => {
	const finishedSkillExtractionIds: string[] = []
	const workers = toSkillJobWorkers(async (skillExtractionId) => {
		finishedSkillExtractionIds.push(skillExtractionId)
		return false
	})
	await runWithTestWorkers(testEnvironment, workers, async () =>
		(await startSkillJob("scan:scan-1", TOPIC_MEMORY_TASK_QUEUE)).result(),
	)
	expect(finishedSkillExtractionIds).toEqual(["scan:scan-1"])
}, 30_000)

test("a second start of a running job is refused, and a job that stopped starts again under its id", async () => {
	// the job runs until the second start has settled
	const secondStart = Promise.withResolvers<unknown>()
	let runCount = 0
	const workers = toSkillJobWorkers(async () => {
		runCount++
		await secondStart.promise
		return false
	})

	// the job's id is taken while it runs, so the sweep's start of it is refused
	await runWithTestWorkers(testEnvironment, workers, async () => {
		const workflow = await startSkillJob("guide:v1:vite")
		secondStart.resolve(await startSkillJob("guide:v1:vite").catch((error: unknown) => error))
		await workflow.result()
		expect(await secondStart.promise).toMatchObject({ name: "WorkflowExecutionAlreadyStartedError" })
		expect(runCount).toBe(1)

		// a workflow that a pause ended leaves its job unfinished, and a later sweep starts the job again
		await (await startSkillJob("guide:v1:vite")).result()
		expect(runCount).toBe(2)
	})
}, 30_000)

test("a job with more runs than one history holds goes on in a new history", async () => {
	// one run more than a history holds
	let runCount = 0
	const workers = toSkillJobWorkers(async () => {
		runCount++
		return runCount <= 100
	})
	await runWithTestWorkers(testEnvironment, workers, async () => {
		const workflow = await startSkillJob("guide:v1:rails")
		await workflow.result()

		// the workflow's latest run is another one than its first
		const latestRun = await testEnvironment.client.workflow.getHandle(workflow.workflowId).describe()
		expect(latestRun.runId).not.toBe(workflow.firstExecutionRunId)
	})
	expect(runCount).toBe(101)
}, 60_000)

test("a failed run is tried again after a wait", async () => {
	// count the attempts, and note when the first one runs
	const firstAttempt = Promise.withResolvers<void>()
	let attemptCount = 0

	// the first attempt fails, and the second one reads the last section
	const workers = toSkillJobWorkers(async () => {
		attemptCount++
		if (attemptCount === 1) {
			firstAttempt.resolve()
			throw new Error("the model is overloaded")
		}
		return false
	})

	// wait for the first attempt before skipping time
	await runWithTestWorkers(testEnvironment, workers, async () => {
		const workflow = await startSkillJob("guide:v1:zod")
		await firstAttempt.promise

		// the wait outlasts a short outage, so each attempt does not use up a hold on the job's allowance
		await testEnvironment.sleep("14 minutes")
		expect(attemptCount).toBe(1)
		await testEnvironment.sleep("2 minutes")
		await workflow.result()
	})
	expect(attemptCount).toBe(2)
}, 30_000)

test("jobs run side by side within their slots, and a topic memory update never waits behind them", async () => {
	// every job keeps its slot until the Journal's update has run
	const topicMemoriesUpdated = Promise.withResolvers<void>()
	const slotsFilled = Promise.withResolvers<void>()
	let runningJobCount = 0
	let mostRunningJobCount = 0
	const finishedSkillExtractionIds: string[] = []

	// count the jobs that run at the same time
	const extractSkillEntries = async (skillExtractionId: string): Promise<boolean> => {
		runningJobCount++
		mostRunningJobCount = Math.max(mostRunningJobCount, runningJobCount)
		if (runningJobCount === SKILL_JOB_SLOT_COUNT) {
			slotsFilled.resolve()
		}

		// keep the slot until the Journal's update has run
		await topicMemoriesUpdated.promise
		runningJobCount--
		finishedSkillExtractionIds.push(skillExtractionId)
		return false
	}
	const workers = toSkillJobWorkers(extractSkillEntries, async () => topicMemoriesUpdated.resolve())

	// start more jobs than there are slots, and the update once every slot is taken
	const skillExtractionIds = Array.from({ length: SKILL_JOB_SLOT_COUNT * 2 + 1 }, (_, i) => `guide:v1:package-${i}`)
	await runWithTestWorkers(testEnvironment, workers, async () => {
		const workflows = await Promise.all(skillExtractionIds.map((skillExtractionId) => startSkillJob(skillExtractionId)))
		await slotsFilled.promise
		await testEnvironment.client.workflow.execute("updateTopicMemoriesWorkflow", {
			taskQueue: TOPIC_MEMORY_TASK_QUEUE,
			workflowId: "topic-memories-beside-skills",
			args: ["scan-1"],
		})

		// wait for one job at a time, because the test server refuses to skip time for two waits at once
		for (const workflow of workflows) {
			await workflow.result()
		}
	})
	expect(mostRunningJobCount).toBe(SKILL_JOB_SLOT_COUNT)
	expect(finishedSkillExtractionIds.sort()).toEqual(skillExtractionIds)
}, 30_000)

test("a succeeded Scan starts its Skill job on the Skill job queue", async () => {
	// a Scan whose stages find nothing and whose closing write queues its Skill job
	const finishedSkillExtractionIds: string[] = []
	const scanWorkers: WorkflowTestWorker[] = [
		{
			taskQueue: SCAN_TASK_QUEUE,
			workflowsPath: new URL("./runTopicScan.ts", import.meta.url).pathname,
			activities: {
				ingestForScan: async () => ({ status: "succeeded", budget: {} }),
				reviewForScan: async () => ({ budget: {} }),
			},
		},
		{ taskQueue: SCAN_CLOSING_TASK_QUEUE, activities: { finishScan: async () => "scan:scan-2" } },
	]
	const skillJobWorkers = toSkillJobWorkers(async (skillExtractionId) => {
		finishedSkillExtractionIds.push(skillExtractionId)
		return false
	})

	// the Scan starts the job as its child, which outlives it
	await runTestWorkflow({
		testEnvironment,
		workflowName: "runTopicScanWorkflow",
		workflowArgs: ["scan-2", "topic-1", "owner-1", "manual"],
		taskQueue: SCAN_TASK_QUEUE,
		workers: [...scanWorkers, ...skillJobWorkers],
		childWorkflowIds: ["skills-scan-2"],
	})
	expect(finishedSkillExtractionIds).toEqual(["scan:scan-2"])
	const skillJobWorkflow = await testEnvironment.client.workflow.getHandle("skills-scan-2").describe()
	expect(skillJobWorkflow.taskQueue).toBe(SKILL_EXTRACTION_TASK_QUEUE)
}, 30_000)
