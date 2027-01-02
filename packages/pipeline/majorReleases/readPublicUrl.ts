// request a public address for the list of Open Source Releases, and try again after a failure that can pass
import { fetchPublicUrl, isRetryableFetchFailure } from "@carlnotes/server/publicFetch"
import { runWithRetries } from "@carlnotes/server/retry"
import { toTimeLimitedSignal } from "@carlnotes/server/timeLimitedSignal"
import { REGISTRY_CLIENT_HEADERS } from "../inspections/packageRegistryFetch"

const REQUEST_ATTEMPTS = 3
const RETRY_DELAY_MS = 3_000

type ReadPublicUrlOptions<Content> = {
	url: string
	// how long one of the requests may take
	timeLimitMs: number
	readResponse: (response: Response) => Promise<Content>
	signal?: AbortSignal
}

/**
 * Requests a public address and returns what the caller reads from its response. The public fetch checks the address
 * and each redirect. Throws the last error after three tries, and at once an error that another try can't change.
 */
export function readPublicUrl<Content>({
	url,
	timeLimitMs,
	readResponse,
	signal,
}: ReadPublicUrlOptions<Content>): Promise<Content> {
	return runWithRetries({
		attempts: REQUEST_ATTEMPTS,
		delayMs: RETRY_DELAY_MS,
		signal,
		isRetryable: isRetryableFetchFailure,
		runAttempt: async () => {
			const requestSignal = toTimeLimitedSignal(timeLimitMs, signal)
			return readResponse(await fetchPublicUrl(url, { headers: REGISTRY_CLIENT_HEADERS, signal: requestSignal }))
		},
	})
}
