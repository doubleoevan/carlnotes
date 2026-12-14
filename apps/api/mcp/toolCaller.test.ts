// a verified MCP bearer token resolves to its user, unless the account is gone or closing
import { afterEach, expect, spyOn, test } from "bun:test"
import { restoreConnectionPool, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import * as oauth2 from "better-auth/oauth2"
import { resolveToolCaller } from "./toolCaller"

// restore the real pool and token checks after each test
afterEach(() => {
	restoreConnectionPool()
	spyOn(oauth2, "verifyJwsAccessToken").mockRestore()
	spyOn(oauth2, "enforceDpopBinding").mockRestore()
})

/**
 * Accepts any bearer token as one the auth server signed for user-1, with no DPoP binding.
 */
function stubVerifiedToken(): void {
	spyOn(oauth2, "verifyJwsAccessToken").mockResolvedValue({ sub: "user-1" } as never)
	spyOn(oauth2, "enforceDpopBinding").mockResolvedValue(undefined as never)
}

/**
 * Returns a request to the MCP server with a bearer token.
 */
function toBearerRequest(): Request {
	return new Request("http://localhost/mcp", { method: "POST", headers: { authorization: "Bearer a.b.c" } })
}

test("an open account's token resolves to its user", async () => {
	// the account is open on the free plan
	stubVerifiedToken()
	stubConnectionPool(({ text }) => (text.includes('from "users"') ? [["free"]] : []))
	expect(await resolveToolCaller(toBearerRequest())).toMatchObject({ kind: "user", userId: "user-1", plan: "free" })
})

test("a closing account's token is rejected as a visitor", async () => {
	// the user read skips a closing account, so it returns no row
	stubVerifiedToken()
	const sentQueries = stubConnectionPool()
	expect(await resolveToolCaller(toBearerRequest())).toMatchObject({ kind: "visitor" })

	// the read names the closing mark
	const userQuery = sentQueries.find((sentQuery) => sentQuery.text.includes('from "users"'))
	expect(userQuery?.text).toContain('"closing_at" is null')
	expect(userQuery?.values).toContain("user-1")
})
