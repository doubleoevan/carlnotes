import { expect, test } from "bun:test"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { AnalysisEvidence, LeadDecisions, LocatedLead } from "./inspectionLeads"
import { createLeadVerifier } from "./inspectionLeadVerdicts"
import { type Judgment, leadJudgmentMessage } from "./inspectionLeadWindow"
import { toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"
import { toCorrection, toFailedRuleName } from "./verificationRules"

function judgment(
	sources: Record<string, string>,
	focus: Pick<LocatedLead, "path" | "kind" | "subject" | "findingType">,
	caller?: string,
) {
	// Keep the judge, verifier and evidence on the same small snapshot.
	const snapshotFiles = new Map(Object.entries(sources))
	const sourceRead = toTestSourceRead({
		files: [...snapshotFiles].map(([path, text]) => toTestSourceReaderFile(path, { lines: text.split("\n").length })),
	})
	const files = new Map(
		sourceRead.map.files.map((file) => [
			file.path,
			{ ...file, callers: file.path === focus.path && caller ? [caller] : [] },
		]),
	)
	const lead: LocatedLead = {
		...focus,
		id: "primary",
		line: 1,
		symbol: "<module>",
		reason: "Verify the operation",
		strength: "weak",
		priority: 0,
	}
	const pass = toFreshInspectionFindingPass(10)
	const evidence: AnalysisEvidence = { seen: [], queries: [], hashes: {} }

	// Include only visible, nonblank lines.
	for (const [path, source] of snapshotFiles) {
		for (const [index, line] of source.split("\n").entries()) {
			if (line.trim()) {
				evidence.seen.push({ path, line: index + 1 })
			}
		}
	}
	// Exercise the same pass and evidence store as the analyzer.
	const decisions: LeadDecisions = {}
	const input: Judgment & { decisions: LeadDecisions } = {
		files,
		group: [lead],
		decisions,
		system: "",
		notes: new Map(),
		options: {
			pass,
			sourceRead,
			snapshotFiles,
			modelFiles: snapshotFiles,
			inspectionKind: focus.kind,
			modulePaths: null,
			context: { pages: [], releases: [], costDollars: 0 },
			savePass: async () => {},
		},
	}
	const verdict = createLeadVerifier(input, [[lead]], snapshotFiles, evidence)
	// Start from a report with complete schema fields.
	const report = {
		filePath: focus.path,
		symbolName: "<module>",
		findingType: lead.findingType,
		subject: lead.subject,
		startLine: 1,
		focusLine: 1,
		endLine: 1,
		severity: "low",
		impact: "low",
		fixEffort: "small",
		isOnHotPath: false,
		mechanism: "The listed sites need the same change.",
		fix: "Check the one policy before dispatch.",
	}
	const answer = (row: object) => verdict.settle(JSON.stringify([{ id: 0, ...row }]))
	return { answer, report, decisions, pass, lead, input, evidence, snapshotFiles, files }
}

test("name an unknown reach in the correction without sharing the failed report", () => {
	const path = "config.ts"
	const { report, input, lead, evidence, snapshotFiles, decisions } = judgment(
		{ [path]: "loadConfig()" },
		{ path, kind: "security", subject: "secrets", findingType: "hardcodedSecret" },
	)
	const verdict = createLeadVerifier(input, [[lead]], snapshotFiles, evidence)
	const refused = { ...report, reachability: "unknown", isEveryControlRead: true }
	// Make no finding or rejection until the analyzer supplies the missing evidence.
	verdict.settle(JSON.stringify([{ id: 0, report: refused }]))
	expect(decisions.primary).toBeUndefined()
	expect(verdict.corrections).toEqual({ 0: "unknownReachability" })
})

test("name the failed rule of a whole answer without sharing any of its text", () => {
	const path = "config.ts"
	const { report, input, lead, evidence, snapshotFiles, decisions } = judgment(
		{ [path]: "loadConfig()" },
		{ path, kind: "quality", subject: "structure", findingType: "mixedResponsibilities" },
	)
	const privateText = "acmePassword"
	const rejection = { id: 0, reason: privateText, lines: [{ path, line: 1 }] }
	const unseenLines = [{ path: privateText, line: 1 }]
	const cases: [answer: unknown, failedRule: string][] = [
		[privateText, "jsonArray"],
		[`[]\n${privateText}`, "jsonArray"],
		[{ ...rejection }, "jsonArray"],
		[[rejection, { id: 0, report }], "duplicateId"],
		[[{ ...rejection, [privateText]: privateText }], "verdictFields"],
		[[{ ...rejection, lines: unseenLines }], "lines_unseenCitation"],
		[[{ id: 0, read: [{ path: privateText, startLine: 1, endLine: 1 }] }], "unknownFile"],
		[[{ id: 0, report: { ...report, filePath: privateText } }], "focusLine_unseenCitation"],
		[[{ id: 0, report: { ...report, relatedSites: unseenLines } }], "relatedSites_unseenCitation"],
		[[{ id: 0, report: { ...report, findingType: privateText } }], "leadLocation"],
		[[{ id: 0, report: { ...report, focusLine: privateText } }], "focusLine_wrongValue"],
	]
	for (const [answer, failedRule] of cases) {
		// Check each answer on its own, and settle nothing.
		const verdict = createLeadVerifier(input, [[lead]], snapshotFiles, evidence)
		verdict.settle(typeof answer === "string" ? answer : JSON.stringify(answer))
		expect(decisions.primary).toBeUndefined()
		const correction = verdict.corrections[0]
		expect(correction && toFailedRuleName(correction)).toBe(failedRule)
		expect(JSON.stringify(correction && toCorrection([correction]))).not.toContain(privateText)
	}
})

test("name the unseen lines of a citation only by numbers that exist in a permitted file", () => {
	const [path, otherPath] = ["config.ts", "cart.ts"]
	const sources = { [path]: "loadConfig()\n\nloadCart()", [otherPath]: "loadCart()\nsaveCart()" }
	const { report, input, lead, evidence, snapshotFiles } = judgment(sources, {
		path,
		kind: "quality",
		subject: "structure",
		findingType: "mixedResponsibilities",
	})
	// Show the first file only.
	evidence.seen = evidence.seen.filter((line) => line.path === path)
	const toFailedRule = (row: object) => {
		const verdict = createLeadVerifier(input, [[lead]], snapshotFiles, evidence)
		verdict.settle(JSON.stringify([{ id: 0, ...row }]))
		return verdict.corrections[0]
	}
	// Name an empty line and an unread one. Leave out a line past the end, an unknown path and a malformed site.
	const sites = [
		{ path, line: 1 },
		{ path, line: 2 },
		{ path: otherPath, line: 2 },
		{ path, line: 4 },
		{ path: "acmePassword", line: 1 },
		{ path: otherPath },
	]
	const cases: [field: string, row: object, lines: number[]][] = [
		["relatedSites", { report: { ...report, relatedSites: sites } }, [2]],
		["lines", { reason: "One purpose.", lines: sites.slice(0, 5) }, [2]],
		["focusLine", { report: { ...report, startLine: 2, focusLine: 2, endLine: 2 } }, [2]],
		// Refuse a supporting site that has another field's shape.
		["supportingSites", { report: { ...report, supportingSites: [{ path, line: 1 }] } }, []],
	]
	for (const [field, row, lines] of cases) {
		expect(toFailedRule(row)).toEqual({ field, problem: "unseenCitation", lines })
	}
})

test("preserve every visible rejection line even across a long series of exports", () => {
	const path = "index.ts"
	const source = Array.from({ length: 24 }, (_, i) => `export const anchor${i}=0`).join("\n")
	const { answer, decisions, evidence } = judgment(
		{ [path]: source },
		{ path, kind: "quality", subject: "structure", findingType: "fragmentedRead" },
	)
	const reason = "All exports are constants."
	// One unseen line invalidates the whole submission.
	answer({ reason, lines: [...evidence.seen, { path, line: 25 }] })
	expect(decisions.primary).toBeUndefined()
	answer({ reason, lines: evidence.seen })
	expect(decisions.primary).toMatchObject({ outcome: "rejected", lines: evidence.seen })
})

test("keep a caller and a rule for context without counting either as a local naming example", () => {
	const path = "shop/prices.ts"
	const sources = {
		[path]: "export const x=1\nexport const y=2\nexport const z=3",
		"AGENTS.md": "Use the business term.",
		"index.ts": "export * from './shop/prices'",
		"outside/item.ts": "export const w=4",
	}
	const { report, answer, pass, decisions } = judgment(
		sources,
		{ path, kind: "quality", subject: "namingAndComments", findingType: "moduleNamingAndComments" },
		"index.ts",
	)
	const context = [
		{ path: "AGENTS.md", line: 1 },
		{ path: "index.ts", line: 1 },
	]
	const local = [
		{ path, line: 2 },
		{ path, line: 3 },
	]
	const submit = (relatedSites: typeof local) =>
		answer({ report: { ...report, relatedSites, namingEvidence: "ordinary" } })

	// Enforce both the threshold and the same-module restriction.
	submit(context)
	submit([...local, { path: "outside/item.ts", line: 1 }])
	expect(decisions.primary).toBeUndefined()
	submit([...context, ...local])
	expect(pass.findings[0]?.affectedSites).toBe(3)
	expect(pass.findings[0]?.qualityEvidence).toMatchObject({
		primarySiteCount: 3,
		sites: [{ path, line: 1 }, ...local, ...context],
	})
})

test("keep the loop subject for a repeated page operation and refuse an unrelated type", () => {
	const filePath = "view/page.ts"
	const { report, answer, decisions, pass } = judgment(
		{ [filePath]: "items.map(loadPrice)" },
		{ path: filePath, kind: "performance", subject: "databaseQueries", findingType: "nPlusOneQuery" },
	)
	const subject = "frontendRenderingAndBundle"
	answer({ report: { ...report, subject, findingType: "sequentialPageRequests" } })
	expect(decisions.primary).toBeUndefined()
	answer({ report: { ...report, subject } })
	expect(pass.findings[0]).toMatchObject({ filePath, subject: "databaseQueries", findingType: "nPlusOneQuery" })
})

test("locate a delegated blocking call at its verified helper without moving independent work", () => {
	const path = "api/search.ts"
	const helper = "api/read.ts"
	const operation = "return readFileSync(name)"
	for (const [line, expected] of [
		["loadIndex()", helper],
		["readSync(loadIndex())", path],
		["loadPrices()", path],
	] as const) {
		const { files, report, answer, pass } = judgment(
			{ [path]: line, [helper]: ["export function loadIndex(){", operation, "}"].join("\n") },
			{ path, kind: "performance", subject: "hotPathIo", findingType: "synchronousIoOnHotPath" },
		)
		// Connect the caller to the named implementation.
		const caller = files.get(path)
		const target = files.get(helper)
		if (!caller || !target) {
			throw Error("Missing call map")
		}
		caller.references = [helper]
		target.symbols = [{ name: "loadIndex", kind: "function", line: 1, endLine: 3, exported: true }]
		// Both citations must survive the change of focus.
		const supportingSites = [{ filePath: helper, symbolName: "loadIndex", startLine: 1, focusLine: 2, endLine: 3 }]
		answer({ report: { ...report, supportingSites, isOnHotPath: true } })
		expect(pass.findings[0]?.filePath).toBe(expected)
		expect(pass.findings[0]?.qualityEvidence?.sites).toEqual(
			expect.arrayContaining([
				{ path, line: 1 },
				{ path: helper, line: 2 },
			]),
		)
	}
})

test("follow a deployment command to its imported worker and require a citation back to the lead", () => {
	const filePath = "infra/service.yml"
	const worker = "infra/consume.ts"
	const launcher = "infra/main.ts"
	const rollout = "infra/restart.yaml"
	const sources = {
		[filePath]: "terminationGracePeriodSeconds: 2\ncommand: [bun, main.ts, consume]",
		[worker]: "export function consume(){return new Worker('mail',send)}",
		[launcher]: "import { consume } from './consume'",
		[rollout]: "run: kubectl rollout restart deployment/mail",
	}
	const { report, answer, input, evidence, snapshotFiles, files, lead, decisions, pass } = judgment(sources, {
		path: filePath,
		kind: "performance",
		subject: "capacityAndDeploys",
		findingType: "deployInterruptsLongWork",
	})

	// Require a real map connection between the entry and the command target.
	const entry = files.get(launcher)
	const target = files.get(worker)
	if (!entry || !target) {
		throw Error("Missing worker")
	}
	entry.references = [worker]
	target.symbols = [{ name: "consume", kind: "function", line: 1, endLine: 1, exported: true }]
	// Check the exact source sent on the first turn.
	const message = leadJudgmentMessage(input, [[lead]], snapshotFiles, evidence)
	expect(message).toContain(worker)
	expect(message).toContain(launcher)

	// Validate an explicit rollout with the worker and grace period at their own sites.
	const location = { startLine: 1, endLine: 1, focusLine: 1, symbolName: "<module>" }
	const controlCheckExplanation = "The shutdown interval is shorter than a job."
	const release = { ...report, filePath: rollout, controlCheckExplanation }
	answer({ report: release })
	expect(decisions.primary).toBeUndefined()
	answer({
		report: {
			...release,
			supportingSites: [
				{ ...location, filePath },
				{ ...location, filePath: worker, symbolName: "consume" },
			],
		},
	})
	expect(pass.findings[0]?.filePath).toBe(rollout)
})

test("give the exact mapped bounds for an overlong span and wait for a verified resubmission", () => {
	const path = "src/users.ts"
	const source = "import { get } from './db'\nfunction load(items) {\n return items.map(get)\n}"
	const { report, input, lead, evidence, snapshotFiles, decisions } = judgment(
		{ [path]: source },
		{ path, kind: "performance", subject: "databaseQueries", findingType: "nPlusOneQuery" },
	)
	const file = input.files.get(path)
	if (!file) {
		throw Error("Missing fixture map")
	}
	// Separate an import from the containing function.
	Object.assign(file, {
		language: "typescript",
		symbols: [{ name: "load", line: 2, endLine: 4, kind: "function", exported: true }],
	})
	Object.assign(lead, { line: 3, symbol: "load" })
	const verdict = createLeadVerifier(input, [[lead]], snapshotFiles, evidence)
	const proposed = { ...report, symbolName: "load", startLine: 1, endLine: 4, focusLine: 3 }
	verdict.settle(JSON.stringify([{ id: 0, report: proposed }]))
	expect(decisions.primary).toBeUndefined()
	// Never forward a raw verifier error or auto-accept a clipped report.
	expect(verdict.corrections[0]).toEqual({
		field: "symbolRange",
		site: 0,
		focusLine: 3,
		allowedStartLine: 2,
		allowedEndLine: 4,
	})
	verdict.settle(JSON.stringify([{ id: 0, report: { ...proposed, startLine: 2 } }]))
	expect(decisions.primary?.outcome).toBe("accepted")
})
