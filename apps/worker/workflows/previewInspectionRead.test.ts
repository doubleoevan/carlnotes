// the read preview workflow tests: the workflow returns the quotes that its activity estimated, a small selection's on
// the read preview queue and a large one on either the original or the dedicated queue.
// the tests load the workflow from the Inspection's workflows file as the inspections worker does
import { afterAll, beforeAll, expect, test } from "bun:test"
import {
	INSPECTION_LARGE_PREVIEW_TASK_QUEUE,
	INSPECTION_READ_PREVIEW_TASK_QUEUE,
	INSPECTION_READ_PREVIEW_WORKFLOW,
	INSPECTION_TASK_QUEUE,
} from "@carlnotes/contracts/inspectionWork"
import type { TestWorkflowEnvironment } from "@temporalio/testing"
import { createWorkflowTestEnvironment, runTestWorkflow } from "./workflowTestFixtures"

// the local test server with time skipping, shared by the tests in this file
let testEnvironment: TestWorkflowEnvironment
beforeAll(async () => {
	testEnvironment = await createWorkflowTestEnvironment()
}, 120_000)
afterAll(async () => {
	await testEnvironment?.teardown()
})

// the Inspection's workflows file and a preview that the owner asked for with a full read's quote included
const WORKFLOWS_PATH = new URL("./runInspection.ts", import.meta.url).pathname
const PREVIEW_INPUT = { topicId: "topic-1", userId: "user-1", ownerFull: false, includeFullInspection: true }

test("a read preview returns the quotes that its activity estimated on the inspections queue", async () => {
	// estimate the read in a stub of the activity. the stub records each preview input
	const previewInputs: unknown[] = []
	const inspectionQuotes = { quote: { topicId: "topic-1", mode: "incremental", estimateCents: 120 } }
	const previewInspectionReadActivity = async (previewInput: unknown): Promise<typeof inspectionQuotes> => {
		previewInputs.push(previewInput)
		return inspectionQuotes
	}

	// run the workflow by its name on the inspections queue
	const workflowResult = await runTestWorkflow({
		testEnvironment,
		workflowName: INSPECTION_READ_PREVIEW_WORKFLOW,
		workflowArgs: [PREVIEW_INPUT],
		taskQueue: INSPECTION_TASK_QUEUE,
		workers: [
			{
				taskQueue: INSPECTION_TASK_QUEUE,
				workflowsPath: WORKFLOWS_PATH,
				activities: { previewInspectionReadActivity },
			},
		],
	})
	expect(workflowResult).toEqual(inspectionQuotes)
	expect(previewInputs).toEqual([PREVIEW_INPUT])
}, 120_000)

test.each([
	[true, INSPECTION_READ_PREVIEW_TASK_QUEUE],
	[false, INSPECTION_LARGE_PREVIEW_TASK_QUEUE],
] as const)(
	"route a preview with isSmallSelection=%s to %s",
	async (isSmallSelection, queue) => {
		// both queues have the activity, and each run records its queue
		const runningTaskQueues: string[] = []
		const toPreviewActivities = (taskQueue: string): { previewInspectionReadActivity: () => Promise<null> } => ({
			previewInspectionReadActivity: async () => {
				runningTaskQueues.push(taskQueue)
				return null
			},
		})
		const workflowResult = await runTestWorkflow({
			testEnvironment,
			workflowName: INSPECTION_READ_PREVIEW_WORKFLOW,
			workflowArgs: [{ ...PREVIEW_INPUT, isSmallSelection, useLargePreviewQueue: true }],
			taskQueue: INSPECTION_TASK_QUEUE,
			workers: [
				{
					taskQueue: INSPECTION_TASK_QUEUE,
					workflowsPath: WORKFLOWS_PATH,
					activities: toPreviewActivities(INSPECTION_TASK_QUEUE),
				},
				{
					taskQueue: queue,
					activities: toPreviewActivities(queue),
				},
			],
		})
		expect(workflowResult).toBeNull()
		expect(runningTaskQueues).toEqual([queue])
	},
	120_000,
)
