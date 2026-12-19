// fetch a document from a public package registry: npm or the Go module proxy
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
): Promise<Response> {
	return retryRemoteRead("registry", (requestSignal) =>
		fetchPublicUrl(registryUrl, {
			signal: AbortSignal.any([requestSignal, AbortSignal.timeout(REGISTRY_REQUEST_TIMEOUT_MS)]),
			redirect: "error",
			headers: requestHeaders,
		}),
	)
}
