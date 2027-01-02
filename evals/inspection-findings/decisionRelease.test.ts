import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InspectionModel } from "@carlnotes/contracts/enums"
import type { InspectionModelAttempt } from "@carlnotes/contracts/inspectionModelCalls"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { completedDecisionReads, quoteDecisionRead } from "./decisionRelease"
import type { FixtureReport } from "./evaluateInspectionFixture"
import { createEvalSpendRecord, evalRound } from "./inspectionEvalSpend"
import { toInspectionModelCallReport } from "./inspectionModelCallReport"
import { hasVerifiedOpusReceipts } from "./opusRelease"

test("an alias without a reported model needs exact independent deployment counts", () => {
	const directory = mkdtempSync(join(tmpdir(), "opus-routes-"))
	const path = join(directory, "receipts.sqlite")
	const ledger = createEvalSpendRecord(path, 60)
	try {
		const alias = "health-inspection-security"
		const modelId = "claude-opus-5-6"
		const receipt = { alias, model: modelId, seen: 1, other: 0, errors: 0 }
		// Settle one simulated proxy call that omitted its deployed model.
		evalRound.run({ suite: "security", round: 1 }, () => {
			const call = { id: "attempt", modelId, modelSource: "configured" as const, alias }
			ledger.record({ ...call, status: "pending", costDollars: null }, 10)
			ledger.record({ ...call, status: "succeeded", costDollars: 0.02 })
		})
		// Reject estimates based on configuration, a different model or the wrong number of calls.
		expect(hasVerifiedOpusReceipts(path)).toBe(false)
		expect(hasVerifiedOpusReceipts(path, [{ ...receipt, model: "claude-opus-5-5" }])).toBe(false)
		expect(hasVerifiedOpusReceipts(path, [{ ...receipt, seen: 2 }])).toBe(false)
		expect(hasVerifiedOpusReceipts(path, [receipt])).toBe(true)
	} finally {
		// Close SQLite before deleting the temporary receipt file.
		ledger.close()
		rmSync(directory, { recursive: true, force: true })
	}
})

test("an Opus read outside the proof is judged on Opus, and every other read on Fable", () => {
	const judgmentAttempt = { role: "recheck", status: "succeeded", modelSource: "provider" } as InspectionModelAttempt
	const opusJudgmentAttempt = { ...judgmentAttempt, alias: "health-inspection-standard", modelId: "claude-opus-5-6" }
	const fableJudgmentAttempt = {
		...judgmentAttempt,
		alias: "health-inspection-performance",
		modelId: "claude-fable-5-2",
	}
	const countOtherModelCalls = (inspectionModel: InspectionModel, modelAttempt: InspectionModelAttempt): number =>
		toInspectionModelCallReport({ attempts: [modelAttempt], inspectionKind: "performance", inspectionModel })
			.otherModelCallCount

	// expect the judgment model of an Inspection that the platform pays for
	expect(countOtherModelCalls("anthropicStandard", opusJudgmentAttempt)).toBe(0)
	expect(countOtherModelCalls("anthropicStandard", fableJudgmentAttempt)).toBe(1)
	for (const inspectionModel of ["anthropicPremium", "openaiPremium", "openaiStandard"] as const) {
		expect(countOtherModelCalls(inspectionModel, fableJudgmentAttempt)).toBe(0)
		expect(countOtherModelCalls(inspectionModel, opusJudgmentAttempt)).toBe(1)
	}
})

test("grade the discovery and judgment routes independently", () => {
	const finder = {
		role: "finder",
		alias: "health-inspection-standard-full",
		status: "succeeded",
		modelId: "claude-opus-5-5",
	} as InspectionModelAttempt
	const guidance = {
		...finder,
		role: "guidance" as const,
		alias: "health-inspection-performance",
		modelId: "claude-fable-5-2",
	}
	const report = (attempts: InspectionModelAttempt[]): ReturnType<typeof toInspectionModelCallReport> =>
		toInspectionModelCallReport({
			attempts,
			inspectionKind: "performance",
			inspectionModel: "anthropicStandard",
			analyzer: "anthropicPremium",
		})
	expect(report([finder, guidance]).otherModelCallCount).toBe(0)
	expect(report([finder, { ...guidance, role: "recheck", modelId: finder.modelId }]).otherModelCallCount).toBe(1)
	expect(report([finder, { ...finder, role: "guidance" }]).otherModelCallCount).toBe(1)
	expect(report([finder, guidance]).decisionModels).toEqual({ guidance: ["claude-fable-5-2"] })
})

test("an eval without a model flag checks which model answered on the expected alias", () => {
	const restoreEnvSettings = saveEnvSettings(["DEFAULT_INSPECTION_MODEL"])
	try {
		// Reject a different provider reply on a correctly configured Opus route.
		delete Bun.env.DEFAULT_INSPECTION_MODEL
		const fableReplyOnOpusRoute = {
			role: "finder",
			alias: "health-inspection-standard-full",
			status: "succeeded",
			modelId: "claude-fable-5-2",
		} as InspectionModelAttempt
		expect(
			toInspectionModelCallReport({ inspectionKind: "performance", attempts: [fableReplyOnOpusRoute] })
				.otherModelCallCount,
		).toBe(1)
		// Require proof of 6.2 when a platform override selects Astra.
		Bun.env.DEFAULT_INSPECTION_MODEL = "openaiPremium"
		const astraAttempt = {
			...fableReplyOnOpusRoute,
			alias: "health-inspection-openai-premium-full",
			modelId: "gpt-6.2-astra",
		}
		expect(
			toInspectionModelCallReport({ inspectionKind: "performance", attempts: [astraAttempt] }).otherModelCallCount,
		).toBe(1)
		expect(
			toInspectionModelCallReport({
				inspectionKind: "performance",
				attempts: [{ ...astraAttempt, modelSource: "proxyReceipt" }],
			}).otherModelCallCount,
		).toBe(0)
		// reject even a verified reply from the failed trial on the same alias
		expect(
			toInspectionModelCallReport({
				inspectionKind: "performance",
				attempts: [{ ...astraAttempt, modelId: "gpt-6.3-astra", modelSource: "provider" }],
			}).otherModelCallCount,
		).toBe(1)
	} finally {
		restoreEnvSettings()
	}
})

test("only a confirmed retry of the same call clears a failed finder attempt", () => {
	// Simulate a transport failure followed by a receipt for the same logical call.
	const failedAttempt = {
		inspectionId: "inspection",
		logicalCallId: "first",
		attempt: 1,
		alias: "health-inspection-openai-premium-full",
		role: "finder",
		status: "failed",
		modelId: "gpt-6.2-astra",
	} as InspectionModelAttempt
	// Confirm the deployed model on the successful second attempt.
	const confirmedRetry = {
		...failedAttempt,
		attempt: 2,
		status: "succeeded" as const,
		modelSource: "provider" as const,
	}
	// Keep pending, unrelated, unconfirmed and off-model work outside the release gate.
	const countOtherModelCalls = (...attempts: InspectionModelAttempt[]): number =>
		toInspectionModelCallReport({ attempts, inspectionKind: "performance", inspectionModel: "openaiPremium" })
			.otherModelCallCount
	expect(countOtherModelCalls(failedAttempt, confirmedRetry)).toBe(0)
	expect(countOtherModelCalls(failedAttempt)).toBe(1)
	expect(countOtherModelCalls(failedAttempt, { ...confirmedRetry, logicalCallId: "other" })).toBe(1)
	// Reject unconfirmed attempts and any conflicting response.
	expect(countOtherModelCalls({ ...failedAttempt, status: "pending" }, confirmedRetry)).toBe(1)
	expect(countOtherModelCalls({ ...failedAttempt, modelId: "other" }, confirmedRetry)).toBe(1)
	expect(countOtherModelCalls(failedAttempt, { ...confirmedRetry, modelSource: "configured" })).toBe(2)
})

test("quote every changed judgment and keep both prior and target charges", () => {
	const prior = {
		kind: "performance",
		fixtureName: "inventory-service",
		readMode: "incremental",
		foundSymbols: ["a", "b"],
		unlabelledFindings: [],
		receiptDollars: 0.75,
		setupDollars: 0.25,
	} as unknown as FixtureReport
	expect(quoteDecisionRead(prior, 0.02)).toBe(1.12)
	expect(quoteDecisionRead({ ...prior, kind: "security" }, 0.02)).toBe(1.04)
	expect(quoteDecisionRead({ ...prior, fixtureName: "worker-deploys", readMode: "full", setupDollars: 0 }, 0.02)).toBe(
		0.79,
	)
})

test("retain only admitted results even when the blocked pair finished with every label", () => {
	// Keep the prior receipt-bearing report immutable.
	const approved = { passEnding: "finished" } as FixtureReport
	const blocked = { passEnding: "finished", passedUnitCount: 20, unitCount: 20 } as FixtureReport
	const saved = {
		inspectionModel: "anthropicStandard" as const,
		microdollars: 90901681,
		refused: true,
		unfinished: [{ key: "blocked", fixtureName: "quality-store", mode: "incremental" as const, estimate: 3.68 }],
		results: { approved, blocked },
	}
	// Refuse reuse for a changed payer balance, route or already finished gate.
	expect(completedDecisionReads(saved, "anthropicStandard", saved.microdollars)).toEqual({ approved })
	expect(saved.results.blocked).toBe(blocked)
	expect(() => completedDecisionReads(saved, "anthropicStandard", 0)).toThrow()
	expect(() => completedDecisionReads(saved, "anthropicPremium", saved.microdollars)).toThrow()
	expect(() => completedDecisionReads({ ...saved, refused: false }, "anthropicStandard", saved.microdollars)).toThrow()
})

test("wait for active charges before admitting another reservation and never exceed the ledger limit", async () => {
	const ledger = createEvalSpendRecord(":memory:", 130)
	try {
		// Keep the second maximum on hold until the first call's real price arrives.
		const first = { id: "one", status: "pending" as const, costDollars: null }
		const second = { ...first, id: "two" }
		await ledger.recordWhenReady(first, 12900)
		const pending = ledger.recordWhenReady(second, 200)
		expect(ledger.totalMicrodollars()).toBe(129000000)
		await ledger.recordWhenReady({ ...first, status: "succeeded", costDollars: 127 })
		await pending
		expect(ledger.totalMicrodollars()).toBe(129000000)
		// Preserve unknown costs and reject a new call that still cannot fit.
		const refused = ledger.recordWhenReady({ ...first, id: "three" }, 100)
		await ledger.recordWhenReady({ ...second, status: "failed" })
		await expect(refused).rejects.toThrow("spend limit reached")
		expect(ledger.totalMicrodollars()).toBe(129000000)
	} finally {
		ledger.close()
	}
})

test("keep each refused retry in the ledger, the release result and the log without charging it", async () => {
	// simulate a previous process holding part of the shared allowance
	const directory = mkdtempSync(join(tmpdir(), "refused-reservations-"))
	const path = join(directory, "charges.sqlite")
	const report = join(directory, "report.json")
	const ledger = createEvalSpendRecord(path, 130)
	try {
		ledger.record({ id: "held", status: "pending", costDollars: null }, 12734)
		ledger.close()

		// isolate the process-wide ledger and pass only synthetic attempts through the real callbacks
		const script = `
			import { recordEvalSpend } from "./evals/inspection-findings/inspectionEvalSpend"
			import { saveReleaseProgress } from "./evals/inspection-findings/pythonRelease"
			const call = {
				logicalCallId: "review", inspectionId: "quality-store-before", readMode: "incremental",
				alias: "fixture-alias", role: "guidance", step: 3, subject: "namingAndComments",
				status: "pending", costDollars: null, tools: [{name: "private-tool-marker"}],
			}
			// try a reservation at the limit and a retry without a price
			for (const [id, attempt, cents] of [["one", 1, 266], ["two", 2, undefined]]) {
				await recordEvalSpend({ ...call, id, attempt }, cents).then(() => { throw Error("unexpected admission") }, () => {})
			}
			await saveReleaseProgress(Bun.argv[1], {}, [], [])
		`
		// run without a provider or the real change ledger
		const child = Bun.spawn([process.execPath, "-e", script, report], {
			env: { INSPECTION_EVAL_LEDGER: path, INSPECTION_EVAL_LIMIT_DOLLARS: "130" },
			stderr: "pipe",
			stdout: "ignore",
		})
		// compare the per-run snapshot to the refusal messages
		const output = await new Response(child.stderr).text()
		expect(await child.exited).toBe(0)
		const saved = await Bun.file(report).json()
		expect(saved).toMatchObject({ refused: true, isBarMet: false, microdollars: 127340000 })
		expect(saved.refusals).toHaveLength(2)
		// identify the request down to the retry and the exact price
		expect(saved.refusals[0]).toMatchObject({
			inspectionId: "quality-store-before",
			readMode: "incremental",
			role: "guidance",
			step: 3,
			subject: "namingAndComments",
			alias: "fixture-alias",
			// verify the physical and logical identifiers separately
			logicalCallId: "review",
			attemptId: "one",
			attempt: 1,
			reason: "limit",
			requestedCents: 266,
			ledgerMicrodollars: 127340000,
			limitMicrodollars: 130000000,
		})
		// keep a missing price distinct from a priced refusal
		expect(saved.refusals[1]).toMatchObject({
			logicalCallId: "review",
			attemptId: "two",
			attempt: 2,
			reason: "missingPrice",
			requestedCents: null,
		})
		// check that logs carry only the selected metadata
		expect(output).not.toContain("private-tool-marker")
		for (const refusal of saved.refusals) {
			expect(output).toContain(JSON.stringify(refusal))
		}
		// reopen the ledger after process exit and verify that no denied attempt became a charge
		const reopened = new Database(path, { readonly: true })
		try {
			const rows = reopened
				.query<{ details: string }, []>("SELECT details FROM refused_reservations ORDER BY rowid")
				.all()
			// match both persisted records to the saved gate
			expect(rows.map(({ details }) => JSON.parse(details))).toEqual(saved.refusals)
			expect(reopened.query("SELECT id FROM charges").all()).toEqual([{ id: "held" }])
		} finally {
			reopened.close()
		}
	} finally {
		// remove only the isolated fixture files
		rmSync(directory, { recursive: true, force: true })
	}
})

test("wake waiting calls when a timeout leaves a receipt pending and preserve its full reservation", async () => {
	const ledger = createEvalSpendRecord(":memory:", 10)
	try {
		const receipt = { id: "timeout", status: "pending" as const, costDollars: null }
		await ledger.recordWhenReady(receipt, 900)
		const blocked = ledger.recordWhenReady({ ...receipt, id: "waiting" }, 200)
		// Receive the same attempt without a final price, as after a gateway timeout.
		await ledger.recordWhenReady(receipt)
		await expect(blocked).rejects.toMatchObject({ refusal: { reason: "limit", requestedCents: 200 } })
		expect(ledger.totalMicrodollars()).toBe(9000000)
		// Reject an unpriced first request and settle the original hold only when its cost arrives.
		await expect(ledger.recordWhenReady({ ...receipt, id: "unpriced" })).rejects.toMatchObject({
			refusal: { reason: "missingPrice" },
		})
		await ledger.recordWhenReady({ ...receipt, status: "succeeded", costDollars: 2 })
		expect(ledger.totalMicrodollars()).toBe(2000000)
	} finally {
		ledger.close()
	}
})

test("credit 5.5 only when the same Security call has the required rejected 5.6 receipts", () => {
	const rejectedAttempt = {
		role: "guidance",
		alias: "health-inspection-security",
		status: "failed",
		effort: "xhigh",
		modelId: "claude-opus-5-6",
		stopReason: "schema_enforcement_failed",
		logicalCallId: "one",
		attempt: 1,
	} as InspectionModelAttempt
	const fallbackAttempt = {
		...rejectedAttempt,
		alias: "inspection-opus-5-5-xhigh",
		status: "succeeded" as const,
		attempt: 3,
		modelId: "claude-opus-5-5",
		stopReason: undefined,
		opusFallback: "schema_enforcement_failed" as const,
	}
	// keep unsupported routes outside the release gate
	const countOtherModelCalls = (attempts: InspectionModelAttempt[]): number =>
		toInspectionModelCallReport({
			attempts,
			inspectionKind: "security",
			inspectionModel: "anthropicStandard",
		}).otherModelCallCount
	expect(countOtherModelCalls([rejectedAttempt, { ...rejectedAttempt, attempt: 2 }, fallbackAttempt])).toBe(0)
	expect(countOtherModelCalls([rejectedAttempt, fallbackAttempt])).toBe(1)
	expect(
		countOtherModelCalls([
			rejectedAttempt,
			{ ...rejectedAttempt, attempt: 2, logicalCallId: "another" },
			fallbackAttempt,
		]),
	).toBe(1)
	expect(
		countOtherModelCalls([
			{ ...rejectedAttempt, stopReason: "cyber_refusal" },
			{ ...fallbackAttempt, opusFallback: "cyber_refusal" },
		]),
	).toBe(0)
})
