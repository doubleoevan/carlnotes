// check that a call waits until it has a rate limit slot, and that the wait ends without one at its wait limit, while
// Redis is down and once the caller stops
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import * as redisRateLimits from "./redisRateLimits"
import { waitForRateLimitSlot } from "./waitForRateLimitSlot"

const RATE_LIMIT_SLOT = { key: "rate-limit:test-calls", slotMs: 1000 }

// the stubbed clock, which only a wait moves, and each wait that the code asked for
let nowMs = 0
let waitsMs: number[] = []

beforeEach(() => {
	// start each test at the same time with no wait and no jitter
	nowMs = 1_700_000_000_000
	waitsMs = []
	spyOn(Date, "now").mockImplementation(() => nowMs)
	spyOn(Math, "random").mockReturnValue(0)

	// each wait moves the clock and takes no real time
	spyOn(Bun, "sleep").mockImplementation(async (waitMs) => {
		waitsMs.push(Number(waitMs))
		nowMs += Number(waitMs)
	})
})

afterEach(() => {
	mock.restore()
})

test("a call with no wait limit waits for minutes until it has the slot", async () => {
	// other calls hold the slot for the first 300 tries
	const takeSlotSpy = spyOn(redisRateLimits, "takeRateLimitSlot")
	takeSlotSpy.mockImplementation(async () => (waitsMs.length < 300 ? 1000 : 0))
	expect(await waitForRateLimitSlot(RATE_LIMIT_SLOT)).toBe(true)
	expect(waitsMs).toHaveLength(300)

	// each try asks for the same slot of the same length
	expect(takeSlotSpy).toHaveBeenCalledTimes(301)
	expect(takeSlotSpy).toHaveBeenLastCalledWith(RATE_LIMIT_SLOT)
})

test("a call goes out without the slot once its wait would pass the wait limit", async () => {
	spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(1000)
	expect(await waitForRateLimitSlot({ ...RATE_LIMIT_SLOT, waitLimitMs: 2500 })).toBe(false)
	expect(waitsMs).toEqual([1000, 1000])
})

test("a call goes out without the slot if Redis cannot be reached, before or during its wait", async () => {
	const takeSlotSpy = spyOn(redisRateLimits, "takeRateLimitSlot").mockResolvedValue(null)
	expect(await waitForRateLimitSlot(RATE_LIMIT_SLOT)).toBe(false)
	expect(waitsMs).toEqual([])

	// Redis goes down after one wait
	takeSlotSpy.mockResolvedValueOnce(1000)
	expect(await waitForRateLimitSlot(RATE_LIMIT_SLOT)).toBe(false)
	expect(waitsMs).toEqual([1000])
})

test("a stopped call leaves the wait and asks for the slot no more", async () => {
	// the caller stops during the first wait
	const stopController = new AbortController()
	const takeSlotSpy = spyOn(redisRateLimits, "takeRateLimitSlot").mockImplementation(async () => {
		stopController.abort(new Error("stopped"))
		return 1000
	})

	// the wait ends with the caller's reason after the one try
	await expect(waitForRateLimitSlot({ ...RATE_LIMIT_SLOT, signal: stopController.signal })).rejects.toThrow("stopped")
	expect(takeSlotSpy).toHaveBeenCalledTimes(1)
	expect(waitsMs).toEqual([1000])
})
