// a podcast episode's script call with the failures that no retry can fix marked non-retryable
import { isBudgetRejection, isInvalidModelRequest } from "@carlnotes/models/models"
import { RejectedScriptError } from "@carlnotes/pipeline/podcast/podcastEpisodeScript"
import { ApplicationFailure } from "@temporalio/activity"

/**
 * Runs a script call, and marks a rejected script, a spent budget, or an invalid model request non-retryable.
 */
export async function withNonRetryableScriptFailures<Result>(runScriptCall: () => Promise<Result>): Promise<Result> {
	try {
		return await runScriptCall()
	} catch (error) {
		// a rejected script already used every draft, so mark the rejection non-retryable
		if (error instanceof RejectedScriptError) {
			throw ApplicationFailure.create({ message: error.message, type: "RejectedScript", nonRetryable: true })
		}

		// a spent budget or an invalid model request, such as a schema the provider does not take, fails for good
		const isBudgetSpent = isBudgetRejection(error)
		if (isBudgetSpent || isInvalidModelRequest(error)) {
			const message = error instanceof Error ? error.message : String(error)
			const failureType = isBudgetSpent ? "BudgetSpent" : "InvalidModelRequest"
			throw ApplicationFailure.create({ message, type: failureType, nonRetryable: true })
		}

		// any other failure retries
		throw error
	}
}
