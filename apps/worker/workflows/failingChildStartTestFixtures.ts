// a workflow interceptor for the Scan workflow's tests that fails the start of two child workflows.
// a test worker loads this file by path
import { EXPLAINER_TOPIC_POST_WORKFLOW } from "@carlnotes/contracts/topicPostWork"
import type { WorkflowInterceptorsFactory, WorkflowOutboundCallsInterceptor } from "@temporalio/workflow"

// the method of an outbound interceptor that starts a child workflow
type StartChildWorkflow = NonNullable<WorkflowOutboundCallsInterceptor["startChildWorkflowExecution"]>

// the child workflows whose start fails, with the error message of each one
const CHILD_START_ERROR_MESSAGES: Record<string, string> = {
	updateTopicMemoriesWorkflow: "the topic memory child could not be started",
	[EXPLAINER_TOPIC_POST_WORKFLOW]: "the explainer topic post could not be started",
}

// throw an error for a listed child workflow, and start every other one
const startChildWorkflowExecution: StartChildWorkflow = (input, next) => {
	const childStartErrorMessage = CHILD_START_ERROR_MESSAGES[input.workflowType]
	if (childStartErrorMessage) {
		throw new Error(childStartErrorMessage)
	}
	return next(input)
}

export const interceptors: WorkflowInterceptorsFactory = () => ({ outbound: [{ startChildWorkflowExecution }] })
