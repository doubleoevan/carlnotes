// Fetch a public package document from npm, the Go module proxy or PyPI.
import { retryRemoteRead } from "@carlnotes/server/inspectionRetry"
import { fetchPublicUrl } from "@carlnotes/server/publicFetch"

// how long one request to a registry may take
const REGISTRY_REQUEST_TIMEOUT_MS = 12_000

/**
 * Fetches a registry document with retries. Each request has a time limit and follows no redirect.
 */
export function fetchRegistryResponse(
	registryUrl: string,
	requestHeaders: Record<string, string> = {},
	signal?: AbortSignal,
): Promise<Response> {
	return retryRemoteRead(
		"registry",
		(requestSignal) =>
			fetchPublicUrl(registryUrl, {
				signal: AbortSignal.any([requestSignal, AbortSignal.timeout(REGISTRY_REQUEST_TIMEOUT_MS)]),
				redirect: "error",
				headers: requestHeaders,
			}),
		signal,
	)
}
