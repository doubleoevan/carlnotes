// the polling of a request whose work can take longer than it: the request is sent again until the work ends

import type { PendingWait } from "@carlnotes/contracts/pendingWork"
import type { ApiResponse } from "./apiClient"

// how long a client polls before its last request, and the wait between two polls. the api waits a few seconds within
// each poll
const POLL_TIME_LIMIT_MS = 85_000
const POLL_INTERVAL_MS = 500

/**
 * Sends a request again while the api responds 202 and returns the first other response. The last request asks for the
 * fallback of work that takes too long. An aborted signal ends the polls with its reason.
 */
export async function sendUntilDone<PolledResponse extends ApiResponse>(
	sendRequest: (pendingWait: PendingWait) => Promise<PolledResponse>,
	signal?: AbortSignal,
): Promise<PolledResponse> {
	// poll until the work is done or the polls run out of time
	const pollsEndAt = Date.now() + POLL_TIME_LIMIT_MS
	while (Date.now() < pollsEndAt) {
		const response = await sendRequest("poll")
		if (response.status !== 202) {
			return response
		}

		// wait for the next poll, and stop if the caller did
		await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
		signal?.throwIfAborted()
	}

	// ask for the fallback
	return sendRequest("final")
}
