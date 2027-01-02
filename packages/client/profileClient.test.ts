// profile client tests: a profile read answers null only for a user the api does not show, and throws on any other
// rejection so the profile screen shows its error state
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { stubFetch } from "./fetchTestFixtures"
import { collectProfileTeamStatuses, fetchProfile, fetchProfileTeamStatuses } from "./profileClient"

// the real fetch to put back after each test
const originalFetch = globalThis.fetch
afterEach(() => {
	mock.restore()
	globalThis.fetch = originalFetch
})

test("profile Team choices survive a failed continuation and retry", async () => {
	// Read the first page and fail on the second.
	const team = {
		teamId: "team-1",
		name: "Club",
		avatarVersion: null,
		role: "member",
		status: "none",
		inviteId: null,
		canDeleteInvite: false,
	} as const
	// Reuse the same responses when retrying a partial read.
	const firstStatusPage = { teams: [team], nextCursor: "next" }
	const lastStatusPage = { teams: [{ ...team, teamId: "team-2" }], nextCursor: null }
	const request = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json(firstStatusPage))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
	// Keep the successful page when its continuation fails.
	const loadedStatusPage = await fetchProfileTeamStatuses("user")
	await expect(fetchProfileTeamStatuses("user", loadedStatusPage.nextCursor ?? "")).rejects.toThrow("503")
	expect(loadedStatusPage.teams).toEqual([team])

	// A retry can continue with the old cursor and chat can collect both pages.
	request
		.mockResolvedValueOnce(Response.json(lastStatusPage))
		.mockResolvedValueOnce(Response.json(firstStatusPage))
		.mockResolvedValueOnce(Response.json(lastStatusPage))
	expect(await fetchProfileTeamStatuses("user", "next")).toEqual(lastStatusPage)
	expect(String(request.mock.calls[2]?.[0])).toContain("?cursor=next")
	expect(await collectProfileTeamStatuses("user")).toEqual([team, ...lastStatusPage.teams])
})

test("fetchProfile reads a 404 as no such user and throws on any other rejection", async () => {
	stubFetch(new Response(null, { status: 404 }))
	expect(await fetchProfile("user-1")).toBeNull()
	stubFetch(new Response(null, { status: 500 }))
	await expect(fetchProfile("user-1")).rejects.toThrow("profile load failed: 500")
})
