// the polling of slow work: the request is sent again while the api responds 202, and the last one asks for the
// fallback
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { PendingWait } from "@carlnotes/contracts/pendingWork"
import { sendUntilDone } from "./pendingWork"

// put the clock and the timers back after each test
afterEach(() => mock.restore())

// skip each wait between two polls
const skipPollWaits = (): void => {
	spyOn(globalThis, "setTimeout").mockImplementation(((onTimeout: () => void) => {
		onTimeout()
		return 0
	}) as never)
}

test("polls until the work ends and returns its response", async () => {
	// two pending responses, then an outcome
	skipPollWaits()
	const sentWaits: PendingWait[] = []
	const response = await sendUntilDone(async (pendingWait) => {
		sentWaits.push(pendingWait)
		return new Response(null, { status: sentWaits.length < 3 ? 202 : 409 })
	})

	// the outcome is returned, whatever its status
	expect(response.status).toBe(409)
	expect(sentWaits).toEqual(["poll", "poll", "poll"])
})

test("an aborted signal ends the polls", async () => {
	// the caller leaves during the first poll
	skipPollWaits()
	const abortController = new AbortController()
	let sentCount = 0
	const polledResponse = sendUntilDone(async () => {
		sentCount += 1
		abortController.abort(new Error("closed"))
		return new Response(null, { status: 202 })
	}, abortController.signal)

	// no second poll is sent
	await expect(polledResponse).rejects.toThrow("closed")
	expect(sentCount).toBe(1)
})

test("the last request asks for the fallback once the polls run out of time", async () => {
	skipPollWaits()
	let now = 0
	spyOn(Date, "now").mockImplementation(() => now)

	// send a request that ends only once it asks for the fallback, a minute apart
	const sentWaits: PendingWait[] = []
	const response = await sendUntilDone(async (pendingWait) => {
		sentWaits.push(pendingWait)
		now += 60_000
		return new Response(null, { status: pendingWait === "final" ? 200 : 202 })
	})

	// two polls, then the request for the fallback
	expect(response.status).toBe(200)
	expect(sentWaits).toEqual(["poll", "poll", "final"])
})
