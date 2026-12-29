import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { requireDisposableDatabase } from "./evalPrivate"
import { maximumCost, readUsage, shipLimitDollars } from "./evalSpend"
import { createEvalSpendRecord } from "./inspection-findings/inspectionEvalSpend"

test("reject shared databases and missing prices before work", () => {
	// validate both the database host and proxy
	expect(() => requireDisposableDatabase("postgres://localhost/carlnotes_smoke", "127.0.0.1:1/v1")).toThrow()
	expect(() => requireDisposableDatabase("postgres://postgres/carlnotes_smoke", "example.org:1/v1")).toThrow()
	requireDisposableDatabase("postgres://postgres/carlnotes_smoke", "127.0.0.1:15487/v1")
	expect(() => maximumCost(undefined, "{}")).toThrow()
	// allow an approved increase while preserving the ceiling
	expect(shipLimitDollars("61")).toBe(61)
	expect(shipLimitDollars("100")).toBe(100)
	expect(shipLimitDollars("200")).toBe(200)
	for (const bad of ["0", "-1", "200.01", "201", "Infinity", "NaN"]) {
		expect(() => shipLimitDollars(bad)).toThrow()
	}
	expect(shipLimitDollars("15")).toBe(15)
})

test("unresolved attempts survive restart and simultaneous admissions cannot reach the cap", () => {
	const dir = mkdtempSync(join(tmpdir(), "eval-hold-"))
	try {
		// keep the final six dollars for owner follow-up
		const file = join(dir, "spend.sqlite")
		const first = createEvalSpendRecord(file, 54)
		const second = createEvalSpendRecord(file, 54)
		const hold = { id: "writer", costDollars: null, status: "pending" as const }
		first.record(hold, 5300)
		expect(() => second.record({ ...hold, id: "retry" }, 100)).toThrow()
		first.close()
		second.close()
		// resume after the first process exits
		const after = createEvalSpendRecord(file, 60)
		expect(after.totalMicrodollars()).toBe(53e6)
		expect(() => after.record({ ...hold, id: "judge" }, 700)).toThrow()
		// settle the original attempt without counting it twice
		after.record({ ...hold, status: "succeeded", costDollars: 1 })
		expect(after.totalMicrodollars()).toBe(1e6)
		after.close()
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test("usage receipts cover event streams and missing prices stay reserved", () => {
	const receipt = '{"usage":{"prompt_tokens":31,"completion_tokens":10}}'
	expect(readUsage(`data: {}\n\ndata: ${receipt}\n\ndata: [DONE]\n`)).toEqual(readUsage(receipt))
	expect(readUsage("data: [DONE]")).toBeUndefined()
	expect(readUsage("data: not-json")).toBeUndefined()
})
