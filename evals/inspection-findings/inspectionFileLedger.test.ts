import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { privatePath } from "../evalPrivate"
import { checkSharedLedger, checkSwiftLedger, createEvalSpendRecord, evalRound } from "./inspectionEvalSpend"
import { judgmentCosts } from "./judgmentCosts"

test("check the ledger directory independently of a pre-push hook's checkout", () => {
	// Build a disposable checkout without inheriting the working repository's Git settings.
	const privateHome = mkdtempSync(join(tmpdir(), "inspection-ledger-"))
	const checkout = join(privateHome, "checkout")
	const executablePath = Bun.env.PATH
	try {
		const checkoutSetup = Bun.spawnSync(["git", "init", "--quiet", checkout], {
			env: { HOME: privateHome, PATH: executablePath },
			stderr: "ignore",
		})
		expect(checkoutSetup.success).toBe(true)

		// Give each child the same hook variables and change only the location it must check.
		function checkLedgerDirectory(home: string) {
			const ledgerProbe = 'import { privatePath } from "./evals/evalPrivate"; privatePath("test.sqlite")'
			return Bun.spawnSync(["bun", "--no-env-file", "-e", ledgerProbe], {
				env: { PATH: executablePath, HOME: home, GIT_DIR: join(checkout, ".git"), GIT_WORK_TREE: checkout },
				stdout: "ignore",
				stderr: "pipe",
			})
		}
		// Allow a private home outside the checkout and reject one inside it.
		expect(checkLedgerDirectory(privateHome).success).toBe(true)
		const unsafeLedger = checkLedgerDirectory(checkout)
		expect(unsafeLedger.success).toBe(false)
		expect(unsafeLedger.stderr.toString()).toContain("Private data must be outside Git")
	} finally {
		rmSync(privateHome, { recursive: true, force: true })
	}
})

test("keep samples and release calls on one ledger at a single approved limit", () => {
	const name = "shared-reads-proof"
	const file = privatePath(`${name}.sqlite`)
	// Refuse lookalike budgets or a different account.
	expect(() => checkSharedLedger(file, "100", "100")).not.toThrow()
	expect(() => checkSharedLedger(file, "100", "99")).toThrow()
	expect(() => checkSharedLedger(file, "101", "101")).toThrow()
	expect(() => checkSharedLedger("another.sqlite", "100", "100")).toThrow()
	expect(() => checkSharedLedger(file, undefined, undefined)).toThrow()
})

test("ship and discovery reserves share pending holds, retries and one settlement", () => {
	const dir = mkdtempSync(join(tmpdir(), "inspection-budget-"))
	const file = join(dir, "ledger.sqlite")
	const ship = createEvalSpendRecord(file, 60)
	const discovery = createEvalSpendRecord(file, 60)
	// Exercise both handles while the first dispatch still has no receipt.
	try {
		const pending = { id: "read", status: "pending" as const, costDollars: null }
		discovery.record(pending, 5900)
		expect(() => ship.record({ ...pending, id: "retry" }, 150)).toThrow()
		const settled = { ...pending, status: "succeeded" as const, costDollars: 58 }
		// Settle a receipt only once before admitting the retry.
		discovery.record(settled)
		ship.record(settled)
		ship.record({ ...pending, id: "retry" }, 150)
		expect(discovery.totalMicrodollars()).toBe(59500000)
	} finally {
		// Close both handles before removing the disposable account.
		ship.close()
		discovery.close()
		rmSync(dir, { recursive: true })
	}
})

test("price the complete context once and distinguish missing token evidence", () => {
	const rates = {
		inputCostPerToken: 0.1,
		cacheReadInputTokenCost: 0.01,
		cacheCreationInputTokenCost: 0.2,
		outputCostPerToken: 0.5,
	}
	const tokens = { input: 10, output: 2, cacheRead: 20, cacheWrite: 5, fiveMinuteWrites: 5, hourWrites: null }
	const attempt = { id: "j", role: "analysis", rates, tokens, costDollars: 3.2 } as InspectionModelAttempt
	const row = judgmentCosts([attempt, attempt], 1, 2, 2)
	expect(row.stages.analysis?.charges).toEqual({ fresh: 1, cached: 0.2, writes: 1, output: 1 })
	expect(row.perResolved).toBe(1.6)
	// Reject a partial token breakdown even when the dollar total is known.
	const missing = judgmentCosts([{ ...attempt, tokens: null }], 1, 1, 1)
	expect(missing.stages.analysis?.charges).toBeNull()
	expect(missing.perResolved).toBeNull()
})

test("preserve numeric usage and step costs through private receipt settlement", () => {
	const dir = mkdtempSync(join(tmpdir(), "inspection-receipt-"))
	const file = join(dir, "ledger.sqlite")
	const ledger = createEvalSpendRecord(file, 6)
	const tokens = { input: 50, output: 80, cacheRead: 120, cacheWrite: 20, fiveMinuteWrites: 20, hourWrites: null }
	const rates = {
		inputCostPerToken: 0.000004,
		outputCostPerToken: 0.00002,
		cacheReadInputTokenCost: 0.0000002,
		cacheCreationInputTokenCost: 0.000005,
	}
	// Count the hold once and settle the same physical id before inspecting the persisted fields.
	try {
		evalRound.run({ suite: "analysis/invented", round: 1 }, () => {
			const attempt = { id: "one", role: "analysis" as const, step: 7, subject: "aiCalls", rates }
			ledger.record({ ...attempt, status: "pending", costDollars: null }, 20)
			const tools = [{ name: "readFile", resultBytes: 144, content: "excluded" }]
			ledger.record({ ...attempt, tokens, durationMs: 310, status: "succeeded", costDollars: 0.001924, tools })
		})
		// Read the saved summary independently of the in-memory meter.
		const reader = new Database(file, { readonly: true })
		try {
			const row = reader.query<{ details: string }, []>("select details from model_attempts where id='one'").get()
			expect(JSON.parse(row?.details ?? "null")).toMatchObject({
				tokens,
				rates,
				durationMs: 310,
				step: 7,
				costDollars: 0.001924,
			})
			expect(row?.details).not.toContain("excluded")
		} finally {
			reader.close()
		}
	} finally {
		// Release the isolated test ledger.
		ledger.close()
		rmSync(dir, { recursive: true })
	}
})

test("bind Swift discovery, judgment and writing to a stopped ledger before raising its cap", () => {
	// Start with the authorized development ledger and its first spending limit.
	const env = {
		INSPECTION_EVAL_LEDGER: privatePath("swift-support-2560.sqlite"),
		LITELLM_BASE_URL: "http://127.0.0.1:46256",
		INSPECTION_EVAL_LIMIT_DOLLARS: "100",
		EVAL_LIMIT_DOLLARS: "100",
		REDIS_URL: "redis://127.0.0.1:1",
	}
	expect(() => checkSwiftLedger(env, false)).not.toThrow()
	for (const key of Object.keys(env)) {
		expect(() => checkSwiftLedger({ ...env, [key]: "wrong" }, true)).toThrow()
	}
	// Reject attempts to change the account, route or cap.
	const raised = { ...env, EVAL_LIMIT_DOLLARS: "200", INSPECTION_EVAL_LIMIT_DOLLARS: "200" }
	expect(() => checkSwiftLedger(raised, false)).toThrow()
	expect(() => checkSwiftLedger(raised, true)).not.toThrow()
	expect(() => checkSwiftLedger({ ...raised, DATABASE_URL: "unavailable" }, true)).toThrow()
})
