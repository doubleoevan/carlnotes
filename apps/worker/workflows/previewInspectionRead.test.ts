// the read preview workflow tests. the workflow returns the quotes that its activity estimated on the inspections queue
// the tests load the workflow from the Inspection's workflows file as the inspections worker does
import { afterAll, beforeAll, expect, test } from "bun:test"
import { INSPECTION_READ_PREVIEW_WORKFLOW, INSPECTION_TASK_QUEUE } from "@carlnotes/contracts/inspectionWork"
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
