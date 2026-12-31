import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { requireDisposableDatabase } from "./evalPrivate"
import { measureStream, readUsage, usageDollars } from "./evalReceipts"
import { maximumCost, shipLimitDollars } from "./evalSpend"
import { createEvalSpendRecord } from "./inspection-findings/inspectionEvalSpend"

test("reject shared databases and missing prices before work", () => {
	// validate both the database host and proxy
	expect(() => requireDisposableDatabase("postgres://localhost/carlnotes_smoke", "127.0.0.1:1/v1")).toThrow()
	expect(() => requireDisposableDatabase("postgres://postgres/carlnotes_smoke", "example.org:1/v1")).toThrow()
	requireDisposableDatabase("postgres://postgres/carlnotes_smoke", "127.0.0.1:15487/v1")
	expect(() => maximumCost(undefined, "{}")).toThrow()
})

test("accept approved cumulative limits through $390", () => {
	// keep all charges on the same record when the approved limit increases
	expect(shipLimitDollars("15")).toBe(15)
	expect(shipLimitDollars("61")).toBe(61)
	expect(shipLimitDollars("82.375")).toBe(82.375)
	expect(shipLimitDollars("100")).toBe(100)
	expect(shipLimitDollars("200")).toBe(200)
	// accept an increase above the previous ceiling and keep the new ceiling inclusive
	expect(shipLimitDollars("200.000001")).toBe(200.000001)
	expect(shipLimitDollars("200.01")).toBe(200.01)
	expect(shipLimitDollars("201")).toBe(201)
	expect(shipLimitDollars("210")).toBe(210)
	expect(shipLimitDollars("300")).toBe(300)
	// Preserve the old boundary and cover the new cumulative ceiling.
	expect(shipLimitDollars("300.000001")).toBe(300.000001)
	expect(shipLimitDollars("300.01")).toBe(300.01)
	expect(shipLimitDollars("301")).toBe(301)
	expect(shipLimitDollars("390")).toBe(390)
	// reject nonpositive, nonnumeric and over-limit settings before opening the record
	for (const invalidDollarLimit of ["0", "-1", "invalid", "Infinity", "NaN", "390.01", "390.000001", "391"]) {
		expect(() => shipLimitDollars(invalidDollarLimit)).toThrow()
	}
})

test("unresolved attempts survive restart and simultaneous admissions cannot reach the cap", () => {
	const ledgerDirectory = mkdtempSync(join(tmpdir(), "eval-hold-"))
	try {
		// reserve the first request and keep overlapping attempts under the approved limit
		const ledgerPath = join(ledgerDirectory, "spend.sqlite")
		const writerSpendRecord = createEvalSpendRecord(ledgerPath, 54)
		const concurrentSpendRecord = createEvalSpendRecord(ledgerPath, 54)
		const pendingWriterCall = { id: "writer", costDollars: null, status: "pending" as const }
		writerSpendRecord.record(pendingWriterCall, 5300)
		expect(() => concurrentSpendRecord.record({ ...pendingWriterCall, id: "retry" }, 100)).toThrow()
		writerSpendRecord.close()
		concurrentSpendRecord.close()
		// resume after the first process exits
		const resumedSpendRecord = createEvalSpendRecord(ledgerPath, 60)
		expect(resumedSpendRecord.totalMicrodollars()).toBe(53e6)
		expect(() => resumedSpendRecord.record({ ...pendingWriterCall, id: "judge" }, 700)).toThrow()
		resumedSpendRecord.close()
		// keep the original hold when raising the limit a second time
		const increasedLimitRecord = createEvalSpendRecord(ledgerPath, 200)
		expect(increasedLimitRecord.totalMicrodollars()).toBe(53e6)
		expect(() => increasedLimitRecord.record({ ...pendingWriterCall, id: "judge-at-maximum" }, 14700)).toThrow()
		increasedLimitRecord.close()
		// check the same outstanding request at the new maximum
		const maximumLimitRecord = createEvalSpendRecord(ledgerPath, shipLimitDollars("390"))
		expect(maximumLimitRecord.totalMicrodollars()).toBe(53e6)
		expect(() => maximumLimitRecord.record({ ...pendingWriterCall, id: "judge-at-new-maximum" }, 33700)).toThrow()
		// settle the original attempt without counting it twice
		maximumLimitRecord.record({ ...pendingWriterCall, status: "succeeded", costDollars: 1 })
		expect(maximumLimitRecord.totalMicrodollars()).toBe(1e6)
		maximumLimitRecord.close()
	} finally {
		rmSync(ledgerDirectory, { recursive: true, force: true })
	}
})

test("usage receipts cover event streams and missing prices stay reserved", () => {
	const receipt = '{"usage":{"prompt_tokens":31,"completion_tokens":10}}'
	expect(readUsage(`data: {}\n\ndata: ${receipt}\n\ndata: [DONE]\n`)).toEqual(readUsage(receipt))
	expect(readUsage("data: [DONE]")).toBeUndefined()
	expect(readUsage("data: not-json")).toBeUndefined()
})

test("charge the cached subset once and include reasoning inside output", () => {
	// Include the same usage in a streamed receipt and reject impossible counts.
	const usage = {
		prompt_tokens: 100,
		prompt_tokens_details: { cached_tokens: 80 },
		completion_tokens: 12,
		completion_tokens_details: { reasoning_tokens: 10 },
	}
	const price = { input: 3, cachedInput: 1, output: 5 }
	expect(usageDollars(JSON.stringify({ usage }), price)).toBe(200)
	expect(usageDollars(`data: ${JSON.stringify({ usage })}\n\ndata: [DONE]`, price)).toBe(200)
	expect(usageDollars(JSON.stringify({ usage: { ...usage, prompt_tokens: 50 } }), price)).toBeNull()
})

test("settle the last receipt even when a long stream starts outside the retained tail", () => {
	// Start midway through an earlier event and keep the final charge before cancellation.
	const tail = 'previous"}\n\ndata: {"usage":{"prompt_tokens":12,"completion_tokens":45}}\n\ndata: [DONE]'
	expect(usageDollars(tail, { input: 1, output: 2 })).toBe(102)
})

test("keep a complete receipt when the provider breaks after its last usage frame", async () => {
	// Read the final receipt before simulating a connection error.
	let provider: ReadableStreamDefaultController<Uint8Array> | undefined
	const charges: (number | null)[] = []
	const source = new ReadableStream<Uint8Array>({
		start(controller) {
			provider = controller
		},
	})
	const response = measureStream(new Response(source), { input: 1, output: 2 }, async (cost) => {
		charges.push(cost)
	})
	const reader = response.body?.getReader()
	if (!reader || !provider) {
		throw Error("Missing stream")
	}
	// Count one receipt even when the error interrupts the next read.
	provider.enqueue(new TextEncoder().encode('data: {"usage":{"prompt_tokens":3,"completion_tokens":5}}\n\n'))
	await reader.read()
	provider.error(new Error("truncated"))
	await expect(reader.read()).rejects.toThrow("truncated")
	expect(charges).toEqual([13])
})

test("return the first token before the receipt and keep interrupted streams reserved", async () => {
	for (const interrupt of [false, true]) {
		// Leave the provider open until the reader confirms the first token.
		const charges: (number | null)[] = []
		let provider: ReadableStreamDefaultController<Uint8Array> | undefined
		const source = new ReadableStream<Uint8Array>({
			start(controller) {
				provider = controller
			},
		})
		const response = measureStream(new Response(source), { input: 1, output: 2 }, async (cost) => {
			charges.push(cost)
		})
		const stream = response.body?.getReader()
		if (!provider || !stream) {
			throw Error("No stream")
		}

		// Verify a second chunk can be split across network packets.
		provider.enqueue(new TextEncoder().encode("data: {}\n\n"))
		expect((await stream.read()).done).toBeFalse()
		expect(charges).toHaveLength(0)
		if (interrupt) {
			await stream.cancel()
			expect(charges).toEqual([null])
			continue
		}
		// Settle exactly once before returning the final result.
		provider.enqueue(new TextEncoder().encode('data: {"usage":{"prompt_tokens":3,'))
		provider.enqueue(new TextEncoder().encode('"completion_tokens":5}}\n\ndata: [DONE]'))
		provider.close()
		// Read both chunks before checking the final charge.
		await stream.read()
		await stream.read()
		expect((await stream.read()).done).toBeTrue()
		expect(charges).toEqual([13])
	}
})
