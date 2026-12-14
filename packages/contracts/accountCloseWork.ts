// the task queue, the workflow name, the workflow id, the attempts, and the input of an account's close, which the api,
// the worker, and its workflow share. the workflow sandbox cannot import the Temporal client, so they live here
import type { AnalyticsEventProperties } from "./analyticsEvents"

// an account's close runs its workflow and its activities on a queue of its own. the workflow name must not change,
// because a close under way replays it by name
export const ACCOUNT_CLOSE_TASK_QUEUE = "account-closes"
export const ACCOUNT_CLOSE_WORKFLOW = "closeAccountWorkflow"

// how many times one group of a close's topic deletes may be attempted. the last attempt returns its failure instead of
// throwing it
export const ACCOUNT_CLOSE_TOPIC_GROUP_ATTEMPTS = 3

// the closing account, the user who closed it, the LiteLLM key the close request already deleted, and the analytics
// properties of that request
export type AccountCloseInput = {
	userId: string
	actingUserId: string
	deletedLiteLLMVirtualKey: string | null
	analyticsProperties: AnalyticsEventProperties
}

/**
 * Returns the workflow id of an account's close, so a second close of the account joins the first.
 */
export function toAccountCloseWorkflowId(userId: string): string {
	return `account-close-${userId}`
}

/**
 * Returns the message of an account close step's failure: the activity's own error if the failure names it as its cause,
 * or the failure's own message.
 */
export function toAccountCloseFailureMessage(stepFailure: unknown): string {
	// the activity's own error, if the failure includes one
	const activityError = stepFailure instanceof Error ? stepFailure.cause : undefined
	if (activityError instanceof Error) {
		return activityError.message
	}
	return stepFailure instanceof Error ? stepFailure.message : String(stepFailure)
}
