import { afterEach, expect, mock, test } from "bun:test"
import { fetchPromptTemplate } from "@carlnotes/models/prompts/fetch"
import { writePrompt } from "@carlnotes/models/prompts/write"
import { analyzeLeads, shouldStopFindingPass } from "./analyzeInspectionLeads"
import { toToolTurn } from "./findInspectionFindingsTestFixtures"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import { evidenceDigest } from "./inspectionFileNotes"
import type { QualityFindingReport } from "./inspectionFindingReports"
import type { LocatedLead } from "./inspectionLeads"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { resolveOpenLeads } from "./resolveOpenLeads"
import { toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"

afterEach(() => mock.restore())
function scenario(): Parameters<typeof analyzeLeads>[0] {
	// Create a single-file judgment with a fresh checkpoint.
	const path = "src/orders.ts"
	const file = toTestSourceReaderFile(path, { lines: 1 })
	const sourceRead = toTestSourceRead({ files: [file] })
	const files = new Map(sourceRead.map.files.map((row) => [row.path, row]))
	const snapshotFiles = new Map([[path, "export const orders = [1,2]"]])
	const pass = toFreshInspectionFindingPass(100)
	pass.scopePathsBySubject = { databaseQueries: [path] }
	// Use one permitted line as both the anchor and the only possible citation.
	const lead: LocatedLead = {
		kind: "performance",
		subject: "databaseQueries",
		path,
		symbol: "orders",
		id: "site",
		priority: 1,
		findingType: "nPlusOneQuery",
		strength: "strong",
		reason: "Check a read per row",
		line: 1,
	}
	return {
		group: [lead],
		files,
		notes: new Map(),
		decisions: {},
		system: "Check the supplied locations.",
		options: {
			pass,
			snapshotFiles,
			modelFiles: snapshotFiles,
			sourceRead,
			inspectionKind: "performance",
			modulePaths: null,
			context: { pages: [], releases: [], costDollars: 0 },
			savePass: async () => {},
		},
	}
}

test("do not pay for an anchor outside the intersection of subject permissions", async () => {
	// Exclude the anchor before any model dispatch.
	const input = scenario()
	input.options.pass.scopePathsBySubject = {}
	stubInspectModel(async () => {
		throw Error("Unexpected dispatch")
	})
	// Leave the excluded anchor unstarted.
	await analyzeLeads(input)
	expect(input.options.pass.step).toBe(0)
	expect(input.decisions).toEqual({})
})

test("cite only visible lines when clearing two leads in one judgment", async () => {
	// Put two related leads on one visible line.
	const input = scenario()
	const lead = input.group[0]
	if (!lead) {
		throw Error("Missing anchor")
	}
	input.group.push({ ...lead, id: "second", strength: "weak" })
	// Fabricate a citation beyond the last line for the second lead.
	const answer = [1, 2].map((line, id) => ({
		id,
		reason: "The input has a fixed size",
		lines: [{ path: lead.path, line }],
	}))
	const calls: Record<string, unknown>[] = []
	stubInspectModel(async (request) => {
		calls.push(request)
		return toStubTextTurn(JSON.stringify(calls.length === 1 ? answer : []))
	})
	// Keep the second chance bounded to the bad citation.
	await analyzeLeads(input)
	expect(input.decisions.site?.outcome).toBe("rejected")
	expect(input.decisions.second?.outcome).toBe("unresolved")
	expect(input.options.pass.step).toBe(2)
	expect(calls[0]?.tools).toBeUndefined()
	expect(calls[1]?.tools).toBeUndefined()
	expect(input.options.pass.activeAnalysis).toBeUndefined()
})

test("refuse tool requests and stop after the one allowed follow-up", async () => {
	// Simulate a model attempting a search on both turns.
	const input = scenario()
	stubInspectModel(async () => toToolTurn("searchText", { text: "missing" }))
	await analyzeLeads(input)
	expect(input.decisions.site?.outcome).toBe("unresolved")
	expect(input.decisions.site?.evidence.queries).toHaveLength(0)
	expect(input.options.pass.step).toBe(2)
})

test("name the failed rule in the one follow-up and accept the corrected report", async () => {
	// Send a report over 300 lines first, and its one line in the follow-up.
	const input = scenario()
	const report = {
		filePath: "src/orders.ts",
		symbolName: "orders",
		findingType: "nPlusOneQuery",
		subject: "databaseQueries",
		startLine: 1,
		focusLine: 1,
		mechanism: "Every order starts one query.",
		fix: "Read the orders in one query.",
		severity: "medium",
		impact: "medium",
		fixEffort: "small",
		isOnHotPath: false,
	}
	// Keep both messages as the model received them.
	const contents: string[] = []
	stubInspectModel(async (request) => {
		contents.push(JSON.stringify(request.messages))
		return toStubTextTurn(JSON.stringify([{ id: 0, report: { ...report, endLine: contents.length === 1 ? 300 : 1 } }]))
	})
	await analyzeLeads(input)
	expect(input.decisions.site?.outcome).toBe("accepted")
	// Expect the rule and its limit in the second message only.
	expect(contents).toHaveLength(2)
	expect(contents[0]).not.toContain("verificationFailure")
	expect(contents[1]).toContain("rangeTooLong")
	expect(contents[1]).toContain("Keep startLine to endLine within 200 lines")
})

test("distinguish a stopped pass from one that reached its budget", async () => {
	// Request a Stop while the budget still has room.
	const first = scenario().options
	first.stopRequested = async () => true
	expect(await shouldStopFindingPass(first)).toBe(true)
	expect(first.pass.ending?.status).toBe("partial")
	// Keep the budget outcome distinct even before the first dispatch.
	const second = scenario().options
	second.pass.budgetDollars = 0
	expect(await shouldStopFindingPass(second)).toBe(true)
	expect(second.pass.ending?.status).toBe("stoppedAtBudget")
})

test("resume at only the unsettled weak mechanism after a saved file judgment", async () => {
	const input = scenario()
	const { pass } = input.options
	const lead = input.group[0]
	if (!lead) {
		throw Error("Missing lead")
	}
	// Add an independent operation to the same file.
	input.group.push({ ...lead, id: "pending", strength: "weak", reason: "Second mechanism", symbol: "fallback" })
	const requests: Record<string, unknown>[] = []
	// Simulate a crash immediately after the first durable receipt.
	const clear = [{ id: 0, reason: "The input is bounded", lines: [{ path: lead.path, line: 1 }] }]
	stubInspectModel(async (request) => {
		requests.push(request)
		return toStubTextTurn(JSON.stringify(clear))
	})
	// Interrupt after recording the first result.
	input.options.savePass = async () => {
		throw Error("Committed")
	}
	await expect(analyzeLeads(input)).rejects.toThrow("Committed")
	// The file was paid for once. The second request contains only the unsettled lead.
	expect(pass.activeAnalysis?.cursor).toBe(1)
	expect(input.decisions.site?.outcome).toBe("rejected")
	expect(input.decisions.pending).toBeUndefined()
	input.options.savePass = async () => {}
	await analyzeLeads(input)
	expect(requests).toHaveLength(2)
	expect(requests[0]?.tools).toBeUndefined()
	// Ensure the follow-up did not expose or bill the settled sibling again.
	expect(requests[1]?.tools).toBeUndefined()
	expect(JSON.stringify(requests[1]?.messages)).not.toContain(lead.reason)
	expect(input.decisions.pending?.outcome).toBe("rejected")
	expect(pass.step).toBe(2)
	expect(pass.activeAnalysis).toBeUndefined()
})

test("ask only about a new lead beside a settled one, and name the rule that its own answer failed", async () => {
	const input = scenario()
	const lead = input.group[0]
	if (!lead) {
		throw Error("Missing lead")
	}
	// Settle the first lead before the file's first request.
	const settledDecision = { outcome: "rejected" as const, evidence: { hashes: {}, queries: [], seen: [] } }
	input.decisions.site = settledDecision
	input.group.push({ ...lead, id: "new", reason: "Second mechanism" })
	// Cite a line past the end first, and the only line in the follow-up.
	const contents: string[] = []
	stubInspectModel(async (request) => {
		contents.push(JSON.stringify(request.messages))
		const lines = [{ path: lead.path, line: contents.length === 1 ? 2 : 1 }]
		return toStubTextTurn(JSON.stringify([{ id: 0, reason: "The input is bounded", lines }]))
	})
	await analyzeLeads(input)

	// Expect the new lead alone in both requests, and the failed rule in the second one.
	expect(contents).toHaveLength(2)
	expect(contents.filter((content) => content.includes(lead.reason))).toEqual([])
	expect(contents[1]).toContain("unseenCitation")
	expect(input.decisions.new?.outcome).toBe("rejected")
	expect(input.decisions.site).toBe(settledDecision)
})

test("resume a follow-up that waits with a correction of the version without rule names", async () => {
	const symbolRange = { field: "symbolRange", site: 0, focusLine: 1, allowedStartLine: 1, allowedEndLine: 1 }
	for (const correction of ["reportEvidence", "unreadControl", symbolRange]) {
		// Restore the state between the first answer and its follow-up.
		const input = scenario()
		const evidence = { hashes: {}, queries: [], seen: [] }
		const savedAnalysis = { cursor: 0, requests: { 0: [] }, corrections: { 0: correction }, evidence }
		Object.assign(input.options.pass, { activeAnalysis: { ...savedAnalysis, identity: evidenceDigest(["site"]) } })

		// Send the saved correction and settle the lead with the answer.
		const contents: string[] = []
		stubInspectModel(async (request) => {
			contents.push(String((request.messages as { content: string }[])[0]?.content))
			const lines = [{ path: "src/orders.ts", line: 1 }]
			return toStubTextTurn(JSON.stringify([{ id: 0, reason: "The input is bounded", lines }]))
		})
		await analyzeLeads(input)
		// Expect one request with the correction as that version kept it.
		expect(contents).toHaveLength(1)
		expect(contents[0]).toContain(`"verificationFailure":${JSON.stringify(correction)}`)
		expect(input.decisions.site?.outcome).toBe("rejected")
	}
})

test("send the actual masked caller and bind a shared mechanism to all original locations", async () => {
	const input = scenario()
	const lead = input.group[0]
	if (!lead) {
		throw Error("Missing lead")
	}
	// Map both sites to the same declaration.
	const file = input.files.get(lead.path)
	if (!file) {
		throw Error("Missing file")
	}
	// Keep both observations within the same declaration, one weak.
	file.symbols = [{ name: lead.symbol, kind: "function", line: 1, endLine: 2, exported: true }]
	input.options.modelFiles.set(lead.path, "function orders(){\n return [1,2] }")
	input.group.push({ ...lead, id: "also", line: 2, strength: "weak" })
	const caller = "src/invoice.ts"
	const peer = toTestSourceReaderFile(caller, { lines: 1, calls: [{ name: lead.symbol, path: lead.path, line: 1 }] })
	input.files.set(caller, { ...peer, callers: [] })
	file.callers = [caller]
	// Only masked evidence may be sent or used for a rejection.
	input.options.pass.scopePathsBySubject = { databaseQueries: [lead.path, caller] }
	input.options.snapshotFiles.set(caller, "raw source")
	input.options.modelFiles.set(caller, "masked caller")
	stubInspectModel(async (request) => {
		// Verify the caller is present on the first turn.
		const messages = JSON.stringify(request.messages)
		expect(messages).toContain("masked caller")
		expect(messages).not.toContain("raw source")
		expect(request.tools).toBeUndefined()
		// One decision covers the two occurrences and keeps the caller dependency.
		return toStubTextTurn(
			JSON.stringify([{ id: 0, reason: "The caller fixes the size", lines: [{ path: caller, line: 1 }] }]),
		)
	})
	await analyzeLeads(input)
	expect(input.decisions.site?.outcome).toBe("rejected")
	expect(input.decisions.also?.outcome).toBe("rejected")
	expect(input.decisions.also?.evidence.hashes[caller]).toBe(peer.hash)
	expect(input.options.pass.step).toBe(1)
})

test("send a mapped rollout with the first worker judgment and leave other services out", async () => {
	// Map two deployment files without any imports from the worker.
	const input = scenario()
	const [lead] = input.group
	if (!lead) {
		throw Error("Missing worker lead")
	}
	const rollout = "deploy/orders.yaml"
	const other = "deploy/invoices.yaml"
	// Permit only the service that runs this worker.
	input.group = [{ ...lead, subject: "capacityAndDeploys", findingType: "deployInterruptsLongWork" }]
	input.options.pass.scopePathsBySubject = { capacityAndDeploys: [lead.path, rollout] }
	for (const path of [rollout, other]) {
		const service = toTestSourceReaderFile(path, { lines: 1 })
		input.files.set(path, { ...service, callers: [], performanceControls: ["capacityAndDeploys"] })
		input.options.modelFiles.set(path, path === rollout ? "drainSeconds: 300" : "another service")
	}
	// Require the first answer to cite the actual deployment line.
	stubInspectModel(async ({ messages }) => {
		const source = JSON.stringify(messages)
		expect(source).toContain("drainSeconds: 300")
		expect(source).not.toContain("another service")
		return toStubTextTurn(JSON.stringify([{ id: 0, reason: "The worker drains", lines: [{ path: rollout, line: 1 }] }]))
	})
	// Check that a later rollout edit can invalidate this verdict.
	await analyzeLeads(input)
	expect(input.options.pass.step).toBe(1)
	expect(input.decisions.site?.outcome).toBe("rejected")
	expect(input.decisions.site?.evidence.hashes[rollout]).toBeDefined()
	expect(input.decisions.site?.evidence.hashes[other]).toBeUndefined()
})

function namingScenario(source: string): {
	input: ReturnType<typeof scenario>
	path: string
	report: QualityFindingReport
} {
	// keep a real, complete source file as the anchor for a naming decision
	const input = scenario()
	const filePath = "src/orders.ts"
	const { options } = input
	options.inspectionKind = "quality"
	options.pass.scopePathsBySubject = { namingAndComments: [filePath] }
	options.snapshotFiles.set(filePath, source)
	input.files.set(filePath, { ...toTestSourceReaderFile(filePath, { lines: source.split("\n").length }), callers: [] })

	// use the whole-file identity the Quality verifier expects
	const lead = input.group[0]
	if (!lead) {
		throw Error("Missing naming lead")
	}
	const subject = "namingAndComments"
	const findingType = "moduleNamingAndComments"
	const symbolName = "<module>"
	Object.assign(lead, { kind: "quality", subject, findingType, symbol: symbolName })

	// script a well-formed ordinary report with only one example
	const report: QualityFindingReport = {
		filePath,
		subject,
		findingType,
		symbolName,
		startLine: 1,
		endLine: 1,
		focusLine: 1,
		severity: "low",
		impact: "low",
		fixEffort: "small",
		isOnHotPath: false,
		namingEvidence: "ordinary",
		mechanism: "Short local names hide the operation.",
		fix: "Use specific names.",
	}
	return { input, path: filePath, report }
}

test("reject an accurate restatement with the visible comment and its operation", async () => {
	// exercise the bundled instruction and cite both lines
	const { input, path } = namingScenario("// Return the item count.\nexport function size(items){return items.length}")
	const { template } = await fetchPromptTemplate("analyze-inspection-leads")
	input.system = writePrompt(template, {}, { verdictBlock: "", reportSchema: "{}" })
	const lines = [
		{ path, line: 1 },
		{ path, line: 2 },
	]
	stubInspectModel(async (request) => {
		const prompt = JSON.stringify(request.system)
		expect(prompt).toContain("accurately restates")
		expect(prompt).toContain("three distinct examples")
		return toStubTextTurn(JSON.stringify([{ id: 0, reason: "The comment describes the returned count.", lines }]))
	})

	// require an actual rejection before granting coverage
	await analyzeLeads(input)
	expect(input.decisions.site).toMatchObject({ outcome: "rejected", lines })
	expect(input.options.pass.findings).toHaveLength(0)
	expect(input.options.pass.step).toBe(1)
})

for (const needsFollowUp of [false, true]) {
	test(`close a verified shortage with citations on the ${needsFollowUp ? "follow-up" : "file"} turn`, async () => {
		// preserve real line numbers across whitespace
		const { input, path, report } = namingScenario("export const x=1\n\nexport const y=2\n")
		let attempt = 0
		stubInspectModel(async (request) => {
			expect(request.tools).toBeUndefined()
			return toStubTextTurn(JSON.stringify(needsFollowUp && attempt++ === 0 ? [] : [{ id: 0, report }]))
		})
		// reject only after validating the report and every nonempty line
		await analyzeLeads(input)
		expect(input.decisions.site).toMatchObject({
			outcome: "rejected",
			lines: [
				{ path, line: 1 },
				{ path, line: 3 },
			],
		})
		expect(input.decisions.site?.reason).toContain("3 distinct examples")
		expect(input.options.pass.findings).toHaveLength(0)
		expect(input.options.pass.step).toBe(needsFollowUp ? 2 : 1)
	})
}

test("preserve a valid ordinary naming group and a single proven contradiction", async () => {
	// distinguish the type of evidence before considering the file length
	for (const ordinary of [true, false]) {
		const { input, path, report } = namingScenario(
			ordinary ? "const x=1\nconst y=2\nconst z=3" : "// Always one\nexport const total=0",
		)
		const relatedSites = (ordinary ? [2, 3] : [2]).map((line) => ({ path, line }))
		const namingEvidence = ordinary ? "ordinary" : "contradiction"
		stubInspectModel(async () =>
			toStubTextTurn(JSON.stringify([{ id: 0, report: { ...report, namingEvidence, relatedSites } }])),
		)
		await analyzeLeads(input)
		expect(input.decisions.site?.outcome).toBe("accepted")
		expect(input.options.pass.findings).toHaveLength(1)
	}
})

test("leave incomplete, repairable and unsupported naming proposals open", async () => {
	// never infer a shortfall from a clipped line, a missing category or a fixable omission
	for (const source of [`const x=1\n${"z".repeat(49000)}`, "const x=1", "const x=1\nconst y=2\nconst z=3"]) {
		const { input, report } = namingScenario(source)
		const proposal = source.includes("\n") ? report : { ...report, namingEvidence: undefined }
		stubInspectModel(async () => toStubTextTurn(JSON.stringify([{ id: 0, report: proposal }])))
		// Keep the report incomplete on both attempts.
		await analyzeLeads(input)
		expect(input.decisions.site?.outcome).toBe("unresolved")
		expect(input.options.pass.step).toBe(2)
	}
})

test("keep a single requested masked range and reject an unseen line on the last turn", async () => {
	const input = scenario()
	const path = "src/orders.ts"
	// Place the evidence past the first excerpt.
	const longFile = `export const orders = [1,2]\n${"// filler text\n".repeat(3000)}// final bound`
	input.options.modelFiles.set(path, longFile)
	let calls = 0
	stubInspectModel(async (request) => {
		expect(request.tools).toBeUndefined()
		// Check the initial evidence before requesting the missing line.
		const messages = JSON.stringify(request.messages)
		if (++calls === 1) {
			expect(messages).not.toContain("final bound")
			return toStubTextTurn(JSON.stringify([{ id: 0, read: [{ path, startLine: 3002, endLine: 3002 }] }]))
		}
		// Return the masked selection only, never an adjacent page or another full session.
		expect(messages).toContain("final bound")
		return toStubTextTurn(JSON.stringify([{ id: 0, reason: "bounded", lines: [{ path, line: 3001 }] }]))
	})
	// Leave the unsupported decision open.
	await analyzeLeads(input)
	expect(input.decisions.site?.outcome).toBe("unresolved")
	expect(calls).toBe(2)
})

test("retain a long cited rejection without exposing a path outside the subject", async () => {
	const input = scenario()
	const path = "src/orders.ts"
	// Put another source beyond the subject boundary.
	const reason = "A fixed list constrains the loop. ".repeat(20).trim()
	input.options.modelFiles.set("other.ts", "hidden caller")
	let calls = 0
	stubInspectModel(async (request) => {
		// Keep the unapproved source off both turns.
		expect(JSON.stringify(request.messages)).not.toContain("hidden caller")
		if (++calls === 1) {
			return toStubTextTurn(JSON.stringify([{ id: 0, read: [{ path: "other.ts", startLine: 1, endLine: 1 }] }]))
		}
		// Name the rule of the refused request.
		expect(JSON.stringify(request.messages)).toContain("unknownFile")
		return toStubTextTurn(JSON.stringify([{ id: 0, reason, lines: [{ path, line: 1 }] }]))
	})
	// Retain the complete reason with its visible line.
	await analyzeLeads(input)
	expect(input.decisions.site).toMatchObject({ outcome: "rejected", reason })
	expect(calls).toBe(2)
})

test("resume an open lead with read tools and require a visible citation before settlement", async () => {
	const input = scenario()
	const { options, decisions } = input
	const path = "src/orders.ts"
	const scoped = { ...input, sessionRule: "Complete the judgment using cited lines." }
	// Leave the initial decision and its single targeted follow-up unanswered.
	stubInspectModel(async () => toStubTextTurn("[]"))
	await analyzeLeads(input)
	expect(decisions.site?.outcome).toBe("unresolved")
	const previous = options.pass.spentDollars
	const charges: number[] = []
	// Interrupt the session just after a paid read. Resume without repeating it.
	options.savePass = async (_, cost) => {
		charges.push(cost)
		if (charges.length === 1) {
			throw Error("interrupted")
		}
	}
	// Drive the ordinary tool turn and a corrective response.
	let turns = 0
	stubInspectModel(async (request) => {
		expect(request.tools).toBeDefined()
		turns++
		if (turns === 1) {
			return toToolTurn("readFile", { path })
		}
		// Send a safe correction without replaying an unverified assertion.
		if (turns === 3) {
			expect(JSON.stringify(request.messages)).toContain("unseenCitation")
			expect(JSON.stringify(request.messages)).not.toContain("This array has two items")
		}
		// Start again in a fresh conversation after three identical rejected submissions.
		if (turns === 5) {
			expect(request.messages).toHaveLength(1)
			return toToolTurn("readFile", { path, repeat: true })
		}
		// Refuse a forged line before accepting the visible one.
		return toStubTextTurn(
			JSON.stringify([{ id: 0, reason: "This array has two items", lines: [{ path, line: turns < 6 ? 999 : 1 }] }]),
		)
	})
	// Continue from the saved tool reply.
	await expect(resolveOpenLeads(scoped)).rejects.toThrow("interrupted")
	expect(options.pass.leadSession).toBeDefined()
	await resolveOpenLeads(scoped)
	// Include the tool call and the rejected submission in the total.
	expect(decisions.site?.outcome).toBe("rejected")
	expect(turns).toBe(6)
	expect(options.pass.step).toBe(8)
	expect(options.pass.leadSession).toBeUndefined()
	expect(options.pass.spentDollars).toBeCloseTo(previous + charges.reduce((total, cost) => total + cost, 0), 8)
})
