// the one Exa client: a search, which the search ingester, a chat turn's web search, and the source suggestions run, and
// a contents read of known urls, which an Inspection's context read runs. both need EXA_API_KEY

// Exa's endpoints
const EXA_SEARCH_ENDPOINT = "https://api.exa.ai/search"
const EXA_CONTENTS_ENDPOINT = "https://api.exa.ai/contents"

// the shape of Exa's search response
export type ExaSearchResponse = {
	results: { url?: string; title?: string | null; highlights?: string[] }[]
	costDollars?: { total?: number }
}

// the shape of Exa's contents response: each url's text and what the read cost
export type ExaContentsResponse = {
	results?: { url?: string; text?: string }[]
	costDollars?: { total?: number }
}

// a search: its query, how many results it asks for, and how long it may take
export type ExaSearchOptions = { query: string; numResults: number; timeoutMs: number }

// a contents read: its urls, the most characters a page returns, and how long it may take
export type ExaContentsOptions = { urls: string[]; maxCharacters: number; timeoutMs: number }

/**
 * Returns whether Exa's key is set, so a caller with nothing to do without it can skip its read.
 */
export function isExaConfigured(): boolean {
	return Boolean(Bun.env.EXA_API_KEY)
}

/**
 * Runs one Exa search with each result's highlights and moderation on. Throws an error on a missing key or a failed
 * response.
 */
export async function searchExa({ query, numResults, timeoutMs }: ExaSearchOptions): Promise<ExaSearchResponse> {
	const searchBody = { query, numResults, type: "auto", moderation: true, contents: { highlights: true } }
	return postExa<ExaSearchResponse>({ endpoint: EXA_SEARCH_ENDPOINT, body: searchBody, timeoutMs, action: "search" })
}

/**
 * Reads the text of known urls through Exa, each limited to its most characters. Throws an error on a missing key or
 * a failed response.
 */
export async function readExaContents({
	urls,
	maxCharacters,
	timeoutMs,
}: ExaContentsOptions): Promise<ExaContentsResponse> {
	const contentsBody = { urls, text: { maxCharacters } }
	return postExa<ExaContentsResponse>({
		endpoint: EXA_CONTENTS_ENDPOINT,
		body: contentsBody,
		timeoutMs,
		action: "contents",
	})
}

/**
 * Posts a request to Exa with the key header, bounded by its timeout, and returns the response's body. Throws an error
 * on a missing key or a failed response.
 */
async function postExa<ExaResponse>({
	endpoint,
	body,
	timeoutMs,
	action,
}: {
	endpoint: string
	body: Record<string, unknown>
	timeoutMs: number
	action: string
}): Promise<ExaResponse> {
	// Exa requires an API key
	const apiKey = Bun.env.EXA_API_KEY
	if (!apiKey) {
		throw new Error("EXA_API_KEY is not set")
	}

	// the request, where a failed response throws an error
	const response = await fetch(endpoint, {
		method: "POST",
		headers: { "x-api-key": apiKey, "content-type": "application/json" },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(timeoutMs),
	})
	if (!response.ok) {
		throw new Error(`exa ${action} returned ${response.status}`)
	}
	return (await response.json()) as ExaResponse
}
