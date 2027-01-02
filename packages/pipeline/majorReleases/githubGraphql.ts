// send a query to GitHub's GraphQL api with the token that reads only public data
import { readGitHubPublicToken } from "@carlnotes/server/githubPublicSettings"
import { throwIfTransientResponse } from "@carlnotes/server/inspectionRetry"
import { FetchStatusError, fetchPublicUrl, readBoundedBody } from "@carlnotes/server/publicFetch"
import { runWithRetries } from "@carlnotes/server/retry"
import { toTimeLimitedSignal } from "@carlnotes/server/timeLimitedSignal"
import { z } from "zod"
import { GITHUB_API_ORIGIN } from "../inspections/githubRequests"

// the only address that gets the token. a redirect is an error, so no other address gets it
const GITHUB_GRAPHQL_URL = `${GITHUB_API_ORIGIN}/graphql`

// GitHub ends a slow query after ten seconds, and the same query often succeeds on the next try
const QUERY_ATTEMPTS = 3
const RETRY_DELAY_MS = 3_000
// GitHub names a wait if too many queries arrive. the query fails if GitHub names a longer wait than this
const MAX_RETRY_DELAY_MS = 120_000
const QUERY_TIMEOUT_MS = 60_000

// the largest response has about 1 MB
const MAX_RESPONSE_BYTES = 50_000_000

// the errors about one repository or file. the response has null for the missing object, and its other data is complete
const MISSING_OBJECT_ERRORS = new Set(["NOT_FOUND", "FORBIDDEN"])

const graphqlResponse = z.object({
	data: z.unknown(),
	errors: z.array(z.object({ type: z.string().optional() })).optional(),
})

type QueryGitHubOptions<Data> = {
	query: string
	variables?: Record<string, unknown>
	dataSchema: z.ZodType<Data>
	signal?: AbortSignal
}

/**
 * Sends a query and returns its data after a check against the schema. Throws an error after three failed attempts, or
 * at once if GitHub names a wait of more than two minutes.
 */
export async function queryGitHub<Data>(options: QueryGitHubOptions<Data>): Promise<Data> {
	const githubToken = readGitHubPublicToken()
	if (!githubToken) {
		throw new Error("GITHUB_PUBLIC_TOKEN is not set")
	}
	return runWithRetries({
		attempts: QUERY_ATTEMPTS,
		signal: options.signal,
		runAttempt: () => sendQuery(options, githubToken),
		toDelayMs: (attemptError) => {
			const { retryAfter: namedDelayMs = 0 } = attemptError as { retryAfter?: number }
			return namedDelayMs > MAX_RETRY_DELAY_MS ? null : Math.max(RETRY_DELAY_MS, namedDelayMs)
		},
	})
}

async function sendQuery<Data>(
	{ query, variables = {}, dataSchema, signal }: QueryGitHubOptions<Data>,
	githubToken: string,
): Promise<Data> {
	// send the query with the token, and follow no redirect
	const queryResponse = await fetchPublicUrl(GITHUB_GRAPHQL_URL, {
		method: "POST",
		redirect: "manual",
		signal: toTimeLimitedSignal(QUERY_TIMEOUT_MS, signal),
		headers: {
			Authorization: `Bearer ${githubToken}`,
			"Content-Type": "application/json",
			"User-Agent": "CarlNotes",
		},
		body: JSON.stringify({ query, variables }),
	})

	// throw an error for a failed response. the error of a limited query has the wait that GitHub names
	await throwIfTransientResponse("github", queryResponse)
	if (!queryResponse.ok) {
		await queryResponse.body?.cancel()
		throw new FetchStatusError("GitHub's GraphQL api", queryResponse.status)
	}

	// GitHub returns status 200 for a query that ran out of time, although some of its data is missing
	const responseText = await readBoundedBody({
		response: queryResponse,
		label: GITHUB_GRAPHQL_URL,
		maxBytes: MAX_RESPONSE_BYTES,
	})
	const { data: queryData, errors: queryErrors = [] } = graphqlResponse.parse(JSON.parse(responseText))
	const queryError = queryErrors.find(({ type: errorType = "" }) => !MISSING_OBJECT_ERRORS.has(errorType))
	if (queryError) {
		throw new Error(`GitHub's GraphQL api returned the error ${queryError.type ?? "without a type"}`)
	}
	return dataSchema.parse(queryData)
}
