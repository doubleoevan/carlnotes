// a podcast episode's script call with the failures that no retry can fix marked non-retryable
import { isBudgetRejection } from "@carlnotes/models/models"
import { RejectedScriptError } from "@carlnotes/pipeline/podcast/podcastEpisodeScript"
import { ApplicationFailure } from "@temporalio/activity"

/**
 * Runs a script call, and marks a rejected script or a spent budget non-retryable.
 */
export async function withNonRetryableScriptFailures<Result>(runScriptCall: () => Promise<Result>): Promise<Result> {
	try {
		return await runScriptCall()
	} catch (error) {
		// a rejected script already used every draft, so mark the rejection non-retryable
		if (error instanceof RejectedScriptError) {
			throw ApplicationFailure.create({ message: error.message, type: "RejectedScript", nonRetryable: true })
		}

		// a spent budget fails for good too. no retry this month can fix a spent budget
		if (isBudgetRejection(error)) {
			const message = error instanceof Error ? error.message : String(error)
			throw ApplicationFailure.create({ message, type: "BudgetSpent", nonRetryable: true })
		}
		throw error
	}
}
