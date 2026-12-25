// calendar client tests: a schedule write whose response body cannot be read, or that never reaches the server, ends
// as a failure, and a stale read is a conflict
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { stubFailingFetch, stubFetch } from "./fetchTestFixtures"
import { sendScheduleChange } from "./scanCalendarClient"

// put the real fetch and console back after each test, and keep the failures' logs out of the run
const realFetch = globalThis.fetch
beforeEach(() => {
	spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
	globalThis.fetch = realFetch
	mock.restore()
})

// a skip of Friday's slot at schedule version 3
const skipFriday = (): ReturnType<typeof sendScheduleChange> =>
	sendScheduleChange("topic-1", { kind: "skip", scheduledSlotDate: "2026-12-11", scheduleVersion: 3 })

test("a saved write or a refusal whose body cannot be read is a failure", async () => {
	stubFetch(new Response("<html></html>", { status: 200 }))
	expect(await skipFriday()).toEqual({ status: "failed" })
	stubFetch(new Response("<html></html>", { status: 422 }))
	expect(await skipFriday()).toEqual({ status: "failed" })
})

test("a write that never reaches the server is a failure, and a stale read is a conflict", async () => {
	stubFailingFetch()
	expect(await skipFriday()).toEqual({ status: "failed" })
	stubFetch(Response.json({ error: "conflict" }, { status: 409 }))
	expect(await skipFriday()).toEqual({ status: "conflict" })
})
