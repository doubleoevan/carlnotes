import { afterEach, beforeEach, expect, test } from "bun:test"
import { z } from "zod"
import { queryGitHub } from "./githubGraphql"
import { type GitHubRequestStub, stubGitHubRequests } from "./githubRequestTestFixtures"

const dataSchema = z.object({ repository: z.object({ name: z.string() }).nullable() })
const repositoryQuery = "query { repository { name } }"
const zodRepositoryResponse = { data: { repository: { name: "zod" } } }

// no test sends a request or waits
let gitHubRequestStub: GitHubRequestStub
beforeEach(() => {
	gitHubRequestStub = stubGitHubRequests()
})
afterEach(() => gitHubRequestStub.restoreGitHubRequests())

test("a query goes to GitHub's api alone, with the token that reads public data", async () => {
	gitHubRequestStub.fetchSpy.mockResolvedValue(Response.json(zodRepositoryResponse))
	expect(await queryGitHub({ query: repositoryQuery, variables: { name: "zod" }, dataSchema })).toEqual(
		zodRepositoryResponse.data,
	)

	// one request with the token, and no redirect takes the token to another host
	expect(gitHubRequestStub.fetchSpy).toHaveBeenCalledTimes(1)
	const [url, requestInit] = gitHubRequestStub.fetchSpy.mock.calls[0] ?? []
	expect(url).toBe("https://api.github.com/graphql")
	expect(requestInit?.redirect).toBe("manual")
	expect(new Headers(requestInit?.headers).get("Authorization")).toBe("Bearer stub-token")
	expect(JSON.parse(String(requestInit?.body))).toEqual({ query: repositoryQuery, variables: { name: "zod" } })
})

test("a query is tried three times", async () => {
	// GitHub reports a query that ran out of time as a server error or as a response with missing data
	gitHubRequestStub.fetchSpy
		.mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }))
		.mockResolvedValueOnce(Response.json({ data: { repository: null }, errors: [{ message: "timed out" }] }))
		.mockResolvedValueOnce(Response.json(zodRepositoryResponse))
	expect(await queryGitHub({ query: repositoryQuery, dataSchema })).toEqual(zodRepositoryResponse.data)
	expect(gitHubRequestStub.fetchSpy).toHaveBeenCalledTimes(3)

	// the query fails with the third error
	gitHubRequestStub.fetchSpy.mockClear()
	gitHubRequestStub.fetchSpy.mockImplementation(async () => new Response("Bad gateway", { status: 502 }))
	await expect(queryGitHub({ query: repositoryQuery, dataSchema })).rejects.toHaveProperty("status", 502)
	expect(gitHubRequestStub.fetchSpy).toHaveBeenCalledTimes(3)
})

test.each([
	["a redirect", () => new Response(null, { status: 302, headers: { Location: "https://example.com" } })],
	["a refused token", () => Response.json({ message: "Bad credentials" }, { status: 401 })],
	["a response without data", () => Response.json({ data: null, errors: [{ type: "RATE_LIMITED" }] })],
	["a response of another form", () => Response.json({ data: { repository: { name: 1 } } })],
	["a page that is no JSON", () => new Response("<html>")],
])("%s is an error", async (_caseName, toUnusableResponse) => {
	gitHubRequestStub.fetchSpy.mockImplementation(async () => toUnusableResponse())
	await expect(queryGitHub({ query: repositoryQuery, dataSchema })).rejects.toThrow()
	expect(gitHubRequestStub.fetchSpy).toHaveBeenCalledTimes(3)
})

test("a repository that can't be read leaves the rest of the response", async () => {
	const hiddenRepositoryResponse = {
		data: { repository: null },
		errors: [{ type: "NOT_FOUND" }, { type: "FORBIDDEN" }],
	}
	gitHubRequestStub.fetchSpy.mockResolvedValue(Response.json(hiddenRepositoryResponse))
	expect(await queryGitHub({ query: repositoryQuery, dataSchema })).toEqual({ repository: null })
})

test("a limited query waits as long as GitHub asks, up to two minutes", async () => {
	const toRateLimitedResponse = (waitSeconds: number): Response =>
		new Response("Too many requests", { status: 429, headers: { "Retry-After": String(waitSeconds) } })
	gitHubRequestStub.fetchSpy
		.mockResolvedValueOnce(toRateLimitedResponse(60))
		.mockResolvedValueOnce(Response.json(zodRepositoryResponse))
	expect(await queryGitHub({ query: repositoryQuery, dataSchema })).toEqual(zodRepositoryResponse.data)
	expect(gitHubRequestStub.sleepSpy).toHaveBeenCalledWith(60_000)

	// a longer wait ends the query
	gitHubRequestStub.fetchSpy.mockClear()
	gitHubRequestStub.fetchSpy.mockResolvedValue(toRateLimitedResponse(3600))
	await expect(queryGitHub({ query: repositoryQuery, dataSchema })).rejects.toHaveProperty("status", 429)
	expect(gitHubRequestStub.fetchSpy).toHaveBeenCalledTimes(1)
})

test("nothing is sent without a token", async () => {
	delete Bun.env.GITHUB_PUBLIC_TOKEN
	await expect(queryGitHub({ query: repositoryQuery, dataSchema })).rejects.toThrow("GITHUB_PUBLIC_TOKEN is not set")
	expect(gitHubRequestStub.fetchSpy).not.toHaveBeenCalled()
})
