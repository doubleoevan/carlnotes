// the Topic Post summary eval's promptfoo provider, which runs the summary writer under test

import { summarizeTopicPost, type TopicPostSummaryInput } from "@carlnotes/pipeline/topicPosts/summarizeTopicPost"
import { runWithRetries } from "@carlnotes/server/retry"
import type { ApiProvider, CallApiContextParams, ProviderResponse } from "promptfoo"

// how many times a case's summary is tried, once more after a timed-out model call
const SUMMARY_ATTEMPTS = 2

// the writer under test. its output is the summary
export const topicPostSummaryWriter: ApiProvider = {
	id: () => "topic-post-summary-writer",
	callApi: writeCaseSummary,
}

// write one case's summary through the app's own writer, from the variables the case gives it
async function writeCaseSummary(_renderedPrompt: string, context?: CallApiContextParams): Promise<ProviderResponse> {
	// the summary, written once more after a timed-out model call. a link case's summary that still repeats its page has
	// none, which shows as an empty output
	const topicPostSummaryInput = context?.vars as TopicPostSummaryInput
	const { summary, costDollars } = await runWithRetries({
		attempts: SUMMARY_ATTEMPTS,
		delayMs: 0,
		runAttempt: () => summarizeTopicPost(topicPostSummaryInput),
		isRetryable: (error) => error instanceof Error && error.name === "TimeoutError",
	})
	return { output: summary ?? "", cost: costDollars }
}
