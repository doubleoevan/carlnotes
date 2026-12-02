import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { configureApiClient } from "./apiClient"
import { fetchRecentUpdatesVideoSource, sendRecentUpdatesVideoPlayed } from "./recentUpdatesVideoClient"

afterEach(() => {
	mock.restore()
	configureApiClient({ apiBaseUrl: "", showError: console.error })
})

test("a chapter start resolves when counted and rejects when the listener endpoint is unavailable", async () => {
	configureApiClient({ apiBaseUrl: "https://test.example", showError: () => {} })
	const transport = spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(Response.json({ ok: true }))
		.mockResolvedValueOnce(new Response(null, { status: 503 }))
	const query = { place: "team", targetId: "team", audience: "visitor", window: "day", anchor: "window" } as const

	// Each chapter start sends one request. The player can ignore a failed count and continue playback.
	await expect(sendRecentUpdatesVideoPlayed(query, "chapter")).resolves.toBeUndefined()
	await expect(sendRecentUpdatesVideoPlayed(query, "chapter")).rejects.toThrow("HTTP 503")
	expect(transport).toHaveBeenCalledTimes(2)
})

test("the reel accepts a signed audio or film URL and rejects a malformed media response", async () => {
	configureApiClient({ apiBaseUrl: "https://test.example", showError: () => {} })
	const signal = new AbortController().signal
	const url = "https://storage.example/reel"
	const transport = spyOn(globalThis, "fetch")
	for (const body of [{ videoUrl: url }, { audioUrl: url }]) {
		transport.mockResolvedValueOnce(Response.json(body))
		expect(await fetchRecentUpdatesVideoSource("/api/media", signal)).toBe(url)
	}

	// Both kinds of media require a signed HTTPS URL.
	for (const body of [
		{ videoUrl: 7 },
		{ videoUrl: "http://storage.example/film" },
		{ audioUrl: "http://storage.example/speech" },
	]) {
		transport.mockResolvedValueOnce(Response.json(body))
		await expect(fetchRecentUpdatesVideoSource("/api/media", signal)).rejects.toThrow()
	}
})
