// check the pace of requests to crates.io: the slot that every worker process shares, the timer of each process for when
// Redis cannot be reached, and a wait for a turn that fails no lookup
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { restoreRedisClient } from "@carlnotes/db/redisClientStub"
import { startFakeRedisStore } from "@carlnotes/db/redisFakeServer"
import * as redisRateLimits from "@carlnotes/db/redisRateLimits"
import type { PackageReleaseEvidence } from "./packageReleaseEvidence"
import { stubCratesIo, toCratesIoResponse } from "./rustPackageTestFixtures"
import { clearRustRegistryReads, createRustEvidenceReader } from "./rustRegistry"

// the slot that every process takes for one request to crates.io
const CRATES_IO_SLOT = { key: "rate-limit:crates-io-requests", slotMs: 1000 }

// a crates.io that lists one release of each crate that the tests read, and one that is down
const CRATE_RELEASES = [{ version: "1.10.0", publishedAt: "2026-04-01T08:00:00Z" }]
const toCrateResponse = toCratesIoResponse({ kettle: CRATE_RELEASES, teapot: CRATE_RELEASES, samovar: CRATE_RELEASES })
const toUnavailableResponse = (): Response => new Response("unavailable", { status: 503 })

// read a crate's evidence as an Inspection of a public repository does
const readCrateEvidence = (crateName: string, signal?: AbortSignal): Promise<PackageReleaseEvidence> =>
	createRustEvidenceReader({ isPublicRepository: true, asOf: new Date("2026-06-01T00:00:00Z"), signal })(crateName, [])

// the time on the stubbed clock, and each wait that the code asked for. the clock moves with each wait and if a test
// moves it
let clockMs = 0
let waitsMs: number[] = []

// give each try for the shared slot the next result, and repeat the last one. a number above zero is how long another
// process holds the slot, and null is a Redis that is down
const stubSharedSlot = (...slotResults: (number | null)[]): ReturnType<typeof spyOn> => {
	let triesForSlot = 0
	return spyOn(redisRateLimits, "takeRateLimitSlot").mockImplementation(
		async () => slotResults[Math.min(triesForSlot++, slotResults.length - 1)] ?? null,
	)
}

// respond as crates.io does, and return the list that the time of each request on the stubbed clock joins
const recordRequestTimesMs = (...toResponses: ((crateName: string) => Response)[]): number[] => {
	const requestTimesMs: number[] = []
	const toTimedResponses = toResponses.map((toResponse) => (crateName: string) => {
		requestTimesMs.push(clockMs)
		return toResponse(crateName)
	})

	// each request adds its time before it gets its response
	stubCratesIo(...toTimedResponses)
	return requestTimesMs
}

beforeEach(() => {
	// start the clock and the list of waits, with no request sent yet
	clearRustRegistryReads()
	clockMs = 50_000
	waitsMs = []
	spyOn(performance, "now").mockImplementation(() => clockMs)

	// a wait ends on the next tick, and its end moves the clock. a wait for nothing is not recorded
	spyOn(Bun, "sleep").mockImplementation(async (waitMs) => {
		waitsMs.push(...(Number(waitMs) > 0 ? [Number(waitMs)] : []))
		const waitEndMs = clockMs + Number(waitMs)
		await new Promise((resolve) => setTimeout(resolve))
		clockMs = Math.max(clockMs, waitEndMs)
	})
})

afterEach(() => {
	// put the real clock, wait, fetch and Redis client back, and leave no pace for another test file to wait for
	mock.restore()
	restoreRedisClient()
	clearRustRegistryReads()
})

test("every request takes the slot that all processes share, a retry included", async () => {
	const takeSlotSpy = stubSharedSlot(0)
	const cratesIoRequests = stubCratesIo(toUnavailableResponse, toCrateResponse)
	await readCrateEvidence("kettle")
	expect(cratesIoRequests).toHaveLength(2)
	expect(takeSlotSpy.mock.calls).toEqual([[CRATES_IO_SLOT], [CRATES_IO_SLOT]])

	// the slot was free both times, so the one wait is the retry's backoff
	expect(waitsMs).toHaveLength(1)
})

test("a request waits until another process's request frees the slot", async () => {
	// keep the slot in a fake Redis, whose clock each wait moves
	mock.restore()
	startFakeRedisStore()
	let nowMs = Date.UTC(2026, 5, 1)
	spyOn(Date, "now").mockImplementation(() => nowMs)
	spyOn(Bun, "sleep").mockImplementation(async (waitMs) => {
		nowMs += Number(waitMs)
	})

	// the other process's request goes out now
	expect(await redisRateLimits.takeRateLimitSlot(CRATES_IO_SLOT)).toBe(0)
	const otherRequestTimeMs = nowMs

	// record when each of this process's requests goes out
	const requestTimesMs: number[] = []
	stubCratesIo((crateName) => {
		requestTimesMs.push(nowMs)
		return toCrateResponse(crateName)
	})
	await readCrateEvidence("kettle")
	await readCrateEvidence("teapot")

	// each request keeps a second from the one before it, whichever process sent that one
	const [firstRequestTimeMs = 0, secondRequestTimeMs = 0] = requestTimesMs
	expect(firstRequestTimeMs - otherRequestTimeMs).toBeGreaterThanOrEqual(1000)
	expect(secondRequestTimeMs - firstRequestTimeMs).toBeGreaterThanOrEqual(1000)
})

test("a wait of minutes for the slot fails no lookup, before the first request or before a retry", async () => {
	// other processes hold the slot for 90 tries of a second before each of this process's requests
	let triesForSlot = 0
	spyOn(redisRateLimits, "takeRateLimitSlot").mockImplementation(async () => (++triesForSlot % 91 ? 1000 : 0))

	// each wait moves the clock that limits the retries
	const lookupStartMs = Date.UTC(2026, 5, 1)
	let nowMs = lookupStartMs
	spyOn(Date, "now").mockImplementation(() => nowMs)
	spyOn(Bun, "sleep").mockImplementation(async (waitMs) => {
		nowMs += Number(waitMs)
	})

	// the retry window of a minute has passed twice by the second request, and the lookup still ends with evidence
	const cratesIoRequests = stubCratesIo(toUnavailableResponse, toCrateResponse)
	const releaseEvidence = await readCrateEvidence("kettle")
	expect(releaseEvidence.latestStablePackageVersion).toBe("1.10.0")
	expect(cratesIoRequests).toHaveLength(2)
	expect(nowMs - lookupStartMs).toBeGreaterThan(180_000)
})

test("the timers of the process run while a request waits for the slot, as an activity's heartbeat does", async () => {
	stubSharedSlot(30, 30, 30, 0)
	spyOn(Bun, "sleep").mockImplementation((waitMs) => new Promise((resolve) => setTimeout(resolve, Number(waitMs))))
	stubCratesIo(toCrateResponse)

	// count the beats of a timer during the lookup
	let heartbeatCount = 0
	const heartbeatInterval = setInterval(() => heartbeatCount++, 5)
	await readCrateEvidence("kettle")
	clearInterval(heartbeatInterval)
	expect(heartbeatCount).toBeGreaterThan(2)
})

test("an Inspection that stops while it waits for the slot sends nothing", async () => {
	// the Inspection stops while another process holds the slot
	const stopController = new AbortController()
	spyOn(redisRateLimits, "takeRateLimitSlot").mockImplementation(async () => {
		stopController.abort(new Error("stopped"))
		return 1000
	})

	// the lookup ends with the reason after one wait
	const cratesIoRequests = stubCratesIo(toCrateResponse)
	await expect(readCrateEvidence("kettle", stopController.signal)).rejects.toThrow("stopped")
	expect(cratesIoRequests).toEqual([])
	expect(waitsMs).toHaveLength(1)
})

test("without Redis, a retry goes out a second after the failed request", async () => {
	stubSharedSlot(null)
	const requestTimesMs = recordRequestTimesMs(toUnavailableResponse, toCrateResponse)
	await readCrateEvidence("kettle")

	// the first wait is the retry's backoff, and the second one is the rest of the second
	expect(waitsMs).toHaveLength(2)
	expect(requestTimesMs).toEqual([50_000, 51_000])
})

test("without Redis, requests of one process keep a second apart", async () => {
	stubSharedSlot(null)
	stubCratesIo(toCrateResponse)
	await readCrateEvidence("kettle")
	expect(waitsMs).toEqual([])

	// the first read took no time on the clock, so the second read waits a whole second
	await readCrateEvidence("kettle")
	expect(waitsMs).toEqual([1000])

	// 400 ms after the second read, the third one waits for the rest of the second
	clockMs += 400
	await readCrateEvidence("kettle")
	expect(waitsMs).toEqual([1000, 600])

	// a second after the third read, the fourth one waits for nothing
	clockMs += 1000
	await readCrateEvidence("kettle")
	expect(waitsMs).toEqual([1000, 600])
})

test("without Redis, reads that start together line up a second apart", async () => {
	stubSharedSlot(null)
	const requestTimesMs = recordRequestTimesMs(toCrateResponse)
	await Promise.all(["kettle", "teapot", "samovar"].map((crateName) => readCrateEvidence(crateName)))
	expect(requestTimesMs).toEqual([50_000, 51_000, 52_000])
})

test("without Redis, the request after a slow read waits a full second from the end of the read", async () => {
	stubSharedSlot(null)
	// the first response arrives 1.8 seconds after its request, as a read with retries does
	const cratesIoRequests = stubCratesIo((crateName) => {
		clockMs += cratesIoRequests.length === 1 ? 1800 : 0
		return toCrateResponse(crateName)
	})
	await readCrateEvidence("kettle")

	// a second after the first request came 0.8 seconds before the read ended
	await readCrateEvidence("kettle")
	expect(waitsMs).toEqual([1000])
})

test("a request that loses Redis keeps a second from the last request that had the slot", async () => {
	// the first request has the slot, and Redis is down for the second one
	stubSharedSlot(0, null)
	stubCratesIo(toCrateResponse)
	await readCrateEvidence("kettle")
	expect(waitsMs).toEqual([])
	await readCrateEvidence("teapot")
	expect(waitsMs).toEqual([1000])
})

test("a request that gets Redis back keeps a second from the last request without the slot", async () => {
	// the first request finds no Redis, and the slot is free for the second one
	stubSharedSlot(null, 0)
	const requestTimesMs = recordRequestTimesMs(toCrateResponse)
	await readCrateEvidence("kettle")
	await readCrateEvidence("teapot")
	expect(requestTimesMs).toEqual([50_000, 51_000])
})

test("a request that waited without Redis asks for the slot again before it goes out", async () => {
	// Redis is down for the second request's first try. it is back a second later, when another process holds the slot
	stubSharedSlot(0, null, 700, 0)
	const requestTimesMs = recordRequestTimesMs(toCrateResponse)
	await readCrateEvidence("kettle")
	await readCrateEvidence("teapot")
	expect(requestTimesMs).toEqual([50_000, expect.any(Number)])
	expect(requestTimesMs[1]).toBeGreaterThanOrEqual(51_700)
})
