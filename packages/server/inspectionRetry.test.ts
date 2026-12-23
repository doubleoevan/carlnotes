import { afterEach, expect, mock, spyOn, test } from "bun:test"
import * as Sentry from "@sentry/bun"
import { inspectionAttempt, isTransientDependency, retryOperation, retryRemoteRead } from "./inspectionRetry"
import { inspectionFaultRates } from "./inspectionSettings"

afterEach(() => mock.restore())

test("a worker rejects any production fault setting and invalid probabilities before polling", () => {
	expect(inspectionFaultRates({ NODE_ENV: "production" })).toEqual({})
	for (const value of ["", "{}", "null", '{"postgres":0}', '{"model":0.05}']) {
		expect(() => inspectionFaultRates({ NODE_ENV: "production", INSPECTION_FAULT_RATES: value })).toThrow()
		expect(() => inspectionFaultRates({ DOPPLER_ENVIRONMENT: "prd", INSPECTION_FAULT_RATES: value })).toThrow()
	}
	// Only named dependencies in an explicit test environment are eligible.
	for (const value of ["", "null", "[]", '{"github":0.5}', '{"storage":2}', '{"model":-1}']) {
		expect(() => inspectionFaultRates({ NODE_ENV: "test", INSPECTION_FAULT_RATES: value })).toThrow()
	}
	for (const NODE_ENV of ["test", "development"]) {
		expect(inspectionFaultRates({ NODE_ENV, INSPECTION_FAULT_RATES: '{"postgres":0,"storage":0.05}' })).toEqual({
			postgres: 0,
			storage: 0.05,
		})
	}
})

function stubRetryClock(): number[] {
	// Advance the same clock used to limit retries.
	const waits: number[] = []
	let time = Date.UTC(2026, 11, 16)
	spyOn(Date, "now").mockImplementation(() => time)
	// record waits without real delays.
	spyOn(Bun, "sleep").mockImplementation(async (delayMs) => {
		waits.push(Number(delayMs))
		time += Number(delayMs)
	})
	spyOn(console, "warn").mockImplementation(() => {})
	return waits
}

for (const boundary of [
	"postgres",
	"storage",
	"github",
	"registry",
	"model",
	"reservation",
	"media",
	"delivery",
] as const) {
	test(`${boundary} retries two transient failures and refuses a permanent rejection`, async () => {
		const delays = stubRetryClock()
		const metrics: Record<string, number> = {}
		const jitter = mock(() => 0.5)
		let calls = 0
		// return success on the third dispatch.
		const run = async (): Promise<number> => {
			if (++calls <= 2) {
				throw Object.assign(new Error("connection terminated"), { code: "ECONNRESET" })
			}
			return calls
		}
		// count only dispatched retries and stop on the permanent response.
		await inspectionAttempt.run({ deadline: Infinity, rates: {}, metrics, random: jitter }, async () => {
			expect(await retryOperation({ boundary, operation: "read", run })).toBe(3)
			expect(jitter).toHaveBeenCalledTimes(2)
			expect(metrics[`${boundary}Retries`]).toBe(2)
			// reject permanent access errors after one attempt.
			const refused = mock(async () => {
				throw Object.assign(new Error("denied"), { status: 403 })
			})
			await expect(retryOperation({ boundary, operation: "read", run: refused })).rejects.toThrow("denied")
			expect(refused).toHaveBeenCalledTimes(1)
		})
		// require increasing retry delays.
		expect(delays[1]).toBeGreaterThan(delays[0] ?? 0)
	})
}

test("a Neon restart can outlast five attempts but never the activity or storage window", async () => {
	const delays = stubRetryClock()
	for (const code of ["08006", "57P01", "57P02", "57P03", "40001", "40P01"]) {
		expect(isTransientDependency({ cause: { code } }, "postgres")).toBe(true)
	}
	expect(isTransientDependency({ code: "23505" }, "postgres")).toBe(false)
	// Let seven connection losses recover within one bounded transaction.
	const reset = Object.assign(new Error("Connection terminated"), { code: "08006" })
	let calls = 0
	const run = async (): Promise<void> => {
		if (++calls < 8) {
			throw reset
		}
		// verify the full failover window was available.
	}
	await retryOperation({ boundary: "postgres", operation: "transaction", run, random: () => 0.5 })
	expect(calls).toBe(8)
	expect(delays.length).toBe(7)
	// Never sleep past the shorter limit.
	for (const window of [60_000, 1400]) {
		const retryStartedAtMs = Date.now()
		await expect(
			retryOperation({
				boundary: "postgres",
				operation: "query",
				random: () => 0.5,
				deadline: retryStartedAtMs + window,
				run: async () => {
					throw reset
				},
			}),
		).rejects.toThrow()
		expect(Date.now() - retryStartedAtMs).toBeLessThan(window)
		expect(Date.now() - retryStartedAtMs).toBeGreaterThan(window * 0.5)
	}
})

test("GitHub and registry reads honor seconds and HTTP dates without retrying forbidden or canceled requests", async () => {
	const waits = stubRetryClock()
	for (const boundary of ["github", "registry"] as const) {
		const run = mock(async () => new Response("ok"))
		run.mockResolvedValueOnce(new Response("", { status: 429, headers: { "retry-after": "2" } }))
		run.mockResolvedValueOnce(
			new Response("", { status: 503, headers: { "retry-after": new Date(Date.now() + 6000).toUTCString() } }),
		)
		expect(await (await retryRemoteRead(boundary, run)).text()).toBe("ok")
		expect(waits.splice(0)).toEqual([2000, 4000])
		// leave permanent denials to the caller.
		run.mockResolvedValueOnce(new Response("", { status: 403 }))
		expect((await retryRemoteRead(boundary, run)).status).toBe(403)
		await expect(retryRemoteRead(boundary, run, AbortSignal.abort())).rejects.toThrow()
		expect(run).toHaveBeenCalledTimes(4)
	}
})

test("a wait before each attempt takes no time from the retries and ends at the caller's deadline", async () => {
	stubRetryClock()
	// wait for 90 seconds before each attempt, longer than the whole retry window
	const waitForTurn = mock(async () => {
		await Bun.sleep(90_000)
	})
	const run = mock(async () => "read")
	const reset = Object.assign(new Error("connection reset"), { code: "ECONNRESET" })
	run.mockRejectedValueOnce(reset).mockRejectedValueOnce(reset)
	expect(await retryOperation({ boundary: "registry", operation: "read", run, waitForTurn })).toBe("read")
	expect(waitForTurn).toHaveBeenCalledTimes(3)

	// the second wait passes the caller's deadline, so no second attempt starts
	run.mockClear()
	run.mockRejectedValue(reset)
	const deadline = Date.now() + 120_000
	const failure = await retryOperation({ boundary: "registry", operation: "read", run, waitForTurn, deadline }).catch(
		(error: unknown) => error,
	)
	expect(isTransientDependency(failure, "registry")).toBe(true)
	expect(run).toHaveBeenCalledTimes(1)
})

test("a stopped caller ends the wait before an attempt and starts no attempt", async () => {
	stubRetryClock()

	// the caller stops during the wait
	const stopController = new AbortController()
	const { signal } = stopController
	const waitForTurn = async (waitSignal?: AbortSignal): Promise<void> => {
		stopController.abort(new Error("stopped"))
		waitSignal?.throwIfAborted()
	}

	// the attempt never runs
	const run = mock(async () => "read")
	await expect(retryOperation({ boundary: "registry", operation: "read", run, signal, waitForTurn })).rejects.toThrow(
		"stopped",
	)
	expect(run).not.toHaveBeenCalled()
})

test("each storage retry has one matching breadcrumb and log free of private key data", async () => {
	stubRetryClock()
	const breadcrumb = spyOn(Sentry, "addBreadcrumb").mockImplementation(() => {})
	const warning = spyOn(console, "warn").mockImplementation(() => {})
	const run = mock(async () => true)
	// simulate two temporary errors containing private object keys.
	const failure = Object.assign(new Error("private-org/repository/key"), { status: 503 })
	run.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure)
	expect(await retryOperation({ boundary: "storage", operation: "read", run })).toBe(true)
	expect(warning).toHaveBeenCalledTimes(2)
	expect(breadcrumb).toHaveBeenCalledTimes(2)
	// compare the sanitized details for every retry.
	for (const [index, [entry]] of breadcrumb.mock.calls.entries()) {
		expect(entry.data).toEqual(warning.mock.calls[index]?.[1])
		expect(entry.data).toMatchObject({ attempt: index + 1, status: 503, operation: "read" })
		expect(JSON.stringify(entry)).not.toContain("private-org")
	}
})

test("a stalled Postgres write returns a transient failure by the activity deadline", async () => {
	// Let the operation outlive the activity and check that no second transaction starts.
	const run = mock(async () => Bun.sleep(300))
	const failure = await retryOperation({
		boundary: "postgres",
		operation: "transaction",
		deadline: Date.now() + 40,
		run,
	}).catch((error) => error)
	expect(isTransientDependency(failure, "postgres")).toBe(true)
	expect(run).toHaveBeenCalledTimes(1)
})
