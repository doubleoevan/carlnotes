// Fetch a public package document from npm, the Go module proxy, PyPI, crates.io, Maven Central, Packagist, NuGet or
// RubyGems.org.
import { isTransientDependency, retryOperation, throwIfTransientResponse } from "@carlnotes/server/inspectionRetry"
import { fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import { setNewestEntry } from "./setNewestEntry"

// how long one request to a registry may take
const REGISTRY_REQUEST_TIMEOUT_MS = 12_000

// how many documents of one registry are cached for their next read
const MAX_CACHED_DOCUMENTS = 32

/**
 * The headers that name the client to a registry that asks each client for its name.
 */
export const REGISTRY_CLIENT_HEADERS = { "User-Agent": "CarlNotes (https://carlnotes.com)" }

/**
 * A response from a registry that holds no document. The status says why.
 */
export class PackageRegistryError extends Error {
	constructor(readonly status: number) {
		super("Package registry document unavailable")
	}
}

/**
 * Checks whether an error means that a registry doesn't have the package. The Go proxy can return a 410 for this.
 */
export function isUnknownPackageError(readError: unknown): boolean {
	return readError instanceof PackageRegistryError && (readError.status === 404 || readError.status === 410)
}

/**
 * Checks whether a registry refused a request because of the number of requests.
 */
export function isRequestLimit(requestError: unknown): boolean {
	return requestError instanceof Error && "status" in requestError && requestError.status === 429
}

/**
 * Checks whether a read failed because the registry is down. A response about one package says nothing about the others.
 */
export function isRegistryOutage(readError: unknown): boolean {
	return !(readError instanceof PackageRegistryError) && isTransientDependency(readError, "registry")
}

/**
 * The parsed documents of one registry by url. The next read of a document revalidates its entity tag.
 */
export type RegistryDocumentCache<RegistryDocument> = Map<
	string,
	{ entityTag: string; registryDocument: RegistryDocument }
>

type ReadRegistryDocumentOptions<RegistryDocument> = {
	documentUrl: string
	// Maven Central says in the response's headers when it received a file
	parseDocument: (documentText: string, responseHeaders: Headers) => RegistryDocument
	maxBytes: number
	requestHeaders?: Record<string, string>
	// without a cache, every read requests the whole document
	documentCache?: RegistryDocumentCache<RegistryDocument>
	// a document with a longer text is not cached
	maxCachedCharacters?: number
	signal?: AbortSignal
	// a registry that publishes a request rate passes a wait. every request takes it first, a retry included, and no
	// wait uses up the time for the retries
	waitForRequestTurn?: (signal?: AbortSignal) => Promise<void>
}

/**
 * Reads a registry document with retries. Each request has a time limit and follows no redirect, so a redirect is a
 * response that holds no document. A cached document is used only after the registry confirms its entity tag.
 */
export async function readRegistryDocument<RegistryDocument>({
	documentUrl,
	parseDocument,
	maxBytes,
	requestHeaders = {},
	documentCache,
	maxCachedCharacters = Number.POSITIVE_INFINITY,
	signal,
	waitForRequestTurn,
}: ReadRegistryDocumentOptions<RegistryDocument>): Promise<RegistryDocument> {
	const cachedDocument = documentCache?.get(documentUrl)
	const headers = cachedDocument ? { ...requestHeaders, "If-None-Match": cachedDocument.entityTag } : requestHeaders
	let documentText = ""
	const response = await retryOperation({
		boundary: "registry",
		operation: "read",
		signal,
		waitForTurn: waitForRequestTurn,
		run: async (requestSignal) => {
			// the time limit starts once the request's turn has come
			const registryResponse = await fetchPublicUrl(documentUrl, {
				signal: AbortSignal.any([requestSignal, AbortSignal.timeout(REGISTRY_REQUEST_TIMEOUT_MS)]),
				redirect: "manual",
				headers,
			})

			// read the document inside the retried request, because a connection can break halfway through it
			if (registryResponse.ok) {
				documentText = await readBoundedBody({ response: registryResponse, label: documentUrl, maxBytes })
			}
			await throwIfTransientResponse("registry", registryResponse)
			return registryResponse
		},
	})
	if (response.status === 304 && cachedDocument) {
		return cachedDocument.registryDocument
	}

	// throw an error that names the status of a response with no document
	if (!response.ok) {
		await response.body?.cancel()
		throw new PackageRegistryError(response.status)
	}
	const registryDocument = parseDocument(documentText, response.headers)

	// cache a tagged document for the next read to revalidate
	const entityTag = response.headers.get("etag")
	if (documentCache && entityTag && documentText.length <= maxCachedCharacters) {
		const cacheEntry = { entityTag, registryDocument }
		setNewestEntry({ entries: documentCache, maxEntries: MAX_CACHED_DOCUMENTS, key: documentUrl, value: cacheEntry })
	}
	return registryDocument
}
