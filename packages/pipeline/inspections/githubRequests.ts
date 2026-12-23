// send a request to GitHub's REST api: its retries, its redirects between the two GitHub hosts and the errors of its
// statuses
import { retryRemoteRead } from "@carlnotes/server/inspectionRetry"
import { RepositoryReadError } from "./repositoryReader"

// the fetch each request is sent through. a test passes one that returns recorded responses
export type FetchUrl = (url: string, init: RequestInit) => Promise<Response>

/**
 * The api host, which alone is sent the reader's token.
 */
export const GITHUB_API_ORIGIN = "https://api.github.com"

// the archive host a tarball redirects to
const GITHUB_ARCHIVE_ORIGIN = "https://codeload.github.com"

// how many redirects one read follows. a renamed repository's archive read follows two
const MAX_REDIRECTS = 3

// the redirect statuses that come with a Location worth following
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * Reads one api path as json, after checking its status.
 */
export async function readGitHubJson<Json>({ fetchUrl, path }: { fetchUrl: FetchUrl; path: string }): Promise<Json> {
	const response = await requestGitHub({ fetchUrl, path, accept: "application/vnd.github+json" })
	await checkGitHubStatus(response, path)
	return (await response.json()) as Json
}

/**
 * Throws for a status that is not ok. GitHub returns 404 for a private repository as for a deleted one.
 */
export async function checkGitHubStatus(response: Response, path: string): Promise<void> {
	if (response.ok) {
		return
	}

	// drop the error's body, which holds the connection open until something reads it
	await response.body?.cancel()
	if (response.status === 404) {
		throw new RepositoryReadError("notFound", `GitHub found nothing at ${path}`)
	}
	throw new RepositoryReadError("failed", `GitHub returned ${response.status} for ${path}`, response.status)
}

/**
 * Sends one GET to an api path through the reader's fetch, which adds the token for api.github.com alone. A redirect is
 * followed by hand to api.github.com or codeload.github.com, and a redirect to any other host is refused before a
 * request is sent.
 */
export async function requestGitHub({
	fetchUrl,
	path,
	accept,
	tag,
}: {
	tag?: string
	fetchUrl: FetchUrl
	path: string
	accept: string
}): Promise<Response> {
	// send each hop, starting from the api path on api.github.com
	const signal = AbortSignal.timeout(path.includes("/tarball/") ? 300_000 : 30_000)
	let requestUrl = new URL(path, GITHUB_API_ORIGIN)
	for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
		// name the version of the api, and on the first hop ask for the page only if its tag has changed
		const headers = new Headers({ Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "CarlNotes" })
		if (tag && !redirectCount) {
			headers.set("If-None-Match", tag)
		}
		const response = await retryRemoteRead(
			"github",
			(requestSignal) => fetchUrl(requestUrl.toString(), { headers, redirect: "manual", signal: requestSignal }),
			signal,
		).catch((error: unknown) => {
			// Preserve a final HTTP rejection for per-file coverage without wrapping cancellation.
			const status = (error as { status?: unknown } | null)?.status
			if (typeof status === "number") {
				throw new RepositoryReadError("failed", `GitHub returned ${status}`, status)
			}
			throw error
		})

		// anything that is not a redirect is the response, and so is a redirect that names nowhere to go
		const location = response.headers.get("location")
		if (!REDIRECT_STATUSES.has(response.status) || !location) {
			return response
		}

		// drop the redirect's body, then follow it only to one of the two GitHub hosts
		await response.body?.cancel()
		requestUrl = new URL(location, requestUrl)
		if (requestUrl.origin !== GITHUB_API_ORIGIN && requestUrl.origin !== GITHUB_ARCHIVE_ORIGIN) {
			throw new RepositoryReadError("redirectRefused", `GitHub redirected ${path} to ${requestUrl.host}`)
		}
	}
	throw new RepositoryReadError("failed", `GitHub redirected ${path} more than ${MAX_REDIRECTS} times`)
}
