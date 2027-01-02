import { afterEach, expect, mock, test } from "bun:test"
import { type InspectionCallContext, inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import { toToolTurn } from "./findInspectionFindingsTestFixtures"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import type { LocatedLead } from "./inspectionLeads"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import { resolveOpenLeads } from "./resolveOpenLeads"
import { prepareResume } from "./restoreInspectionCheckpoint"
import { toTestSourceRead, toTestSourceReaderFile } from "./sourceReadTestFixtures"

type SessionInput = Parameters<typeof resolveOpenLeads>[0]
type Request = { messages: { role: string; content: string }[] }

const APP_PATH = "api/src/app.ts"
const STORE_PATH = "api/src/store.ts"
// a report that every check accepts except for its range, which is over 200 lines
const LONG_REPORT = {
	filePath: APP_PATH,
	symbolName: "<module>",
	findingType: "mixedResponsibilities",
	subject: "structure",
	startLine: 1,
	endLine: 683,
	focusLine: 285,
	mechanism: "The file answers requests and stores sessions.",
	fix: "Move the session store to its own file.",
	severity: "medium",
	impact: "medium",
	fixEffort: "medium",
	isOnHotPath: false,
	responsibilities: ["Answer the requests", "Store the sessions"],
}
const REPORT = { ...LONG_REPORT, startLine: 280, endLine: 290 }

afterEach(() => mock.restore())

for (const isUsingAnthropicOptions of [false, true]) {
	test(`a full lead conversation resumes with ${isUsingAnthropicOptions ? "provider compaction" : "the last tool exchange"}`, async () => {
		const input = openLeads("app")
		const { pass } = input.options
		let calls = 0
		// Fill the context on the second read with cached input.
		stubInspectModel(async () => {
			calls++
			if (calls > 2) {
				return toReportTurn({ ...REPORT, relatedSites: [{ path: STORE_PATH, line: 11 }] })
			}
			// Include the cached prefix in the context check.
			const turn = toToolTurn("readFile", { path: STORE_PATH, startLine: calls * 10, endLine: calls * 10 + 2 })
			if (calls === 2 && turn.usage) {
				turn.usage.cache_read_input_tokens = 172000
			}
			return turn
		}, isUsingAnthropicOptions)
		// Stop after the checkpoint and verify the older read is still available for citation.
		input.options.savePass = async () => {
			if (pass.step === 2) {
				throw Error("resume")
			}
		}
		// Compare checkpoint histories before resuming.
		await expect(resolveOpenLeads(input)).rejects.toThrow("resume")
		expect(pass.messages).toHaveLength(isUsingAnthropicOptions ? 5 : 3)
		if (!isUsingAnthropicOptions) {
			expect(JSON.stringify(pass.messages[0])).toContain("previouslyRead")
		}
		expect(pass.leadSession?.evidence.seen).toContainEqual({ path: STORE_PATH, line: 11 })
		// Use only one more turn to reach the decision.
		Object.assign(pass, JSON.parse(JSON.stringify(pass)))
		await resolveOpenLeads(input)
		expect(input.decisions.app?.outcome).toBe("accepted")
		expect(calls).toBe(3)
	})
}

test("restart an oversized customer Anthropic turn without allowing a citation to a discarded read", async () => {
	// Fill the budget with a cached prefix and a read outside the opening.
	const input = openLeads("app")
	const { pass } = input.options
	let calls = 0
	stubInspectModel(async () => {
		if (calls++ > 0) {
			return toReportTurn(REPORT)
		}
		// Include the cached prompt in the next request estimate.
		const turn = toToolTurn("readFile", { path: STORE_PATH, startLine: 10, endLine: 12 })
		if (turn.usage) {
			turn.usage.cache_read_input_tokens = 172000
		}
		return turn
	})
	// Check the persisted boundary before the next request.
	input.options.savePass = async () => {
		if (pass.step === 1) {
			expect(pass.messages).toHaveLength(1)
			expect(pass.leadSession?.evidence.seen).not.toContainEqual({ path: STORE_PATH, line: 11 })
		}
	}
	// Complete the verdict against the fresh opening.
	const context = { customerProvider: "anthropic", inspectionPayer: "customer" } as InspectionCallContext
	await inspectionCallContext.run(context, () => resolveOpenLeads(input))
	expect(input.decisions.app?.outcome).toBe("accepted")
	expect(calls).toBe(2)
})

test("a repeated refused answer ends its lead after six, and the pass goes on with the next lead", async () => {
	// Repeat the refused report for the first lead and settle the second one.
	const input = openLeads("app", "store")
	const requests = answerWith(({ messages }) =>
		messages[0]?.content.includes('"line":285') ? toReportTurn(LONG_REPORT) : toRejectionTurn(),
	)
	await resolveOpenLeads(input)
	expect(requests).toHaveLength(7)
	expect(input.decisions.app).toMatchObject({ outcome: "unresolved", isLeadSessionEnded: true })
	expect(input.decisions.store?.outcome).toBe("rejected")

	// Tell the model the rule from the first correction on, and again in the fresh conversation.
	const explanation = "Keep startLine to endLine within 200 lines around the lead's line."
	expect(requests.map(({ messages }) => messages.length)).toEqual([1, 2, 2, 1, 2, 2, 1])
	expect(requests[0]?.messages[0]?.content).not.toContain("rangeTooLong")
	expect(requests[1]?.messages[1]?.content).toStartWith('{"verificationFailure":"rangeTooLong","explanation":"')
	expect(requests[3]?.messages[0]?.content).toContain('"verificationFailure":"rangeTooLong"')
	expect(requests.slice(1, 6).every(({ messages }) => messages.at(-1)?.content.includes(explanation))).toBe(true)

	// Count the ended session, and start no other one on the same lead.
	const { pass } = input.options
	expect(pass.usage.endedLeadSessions).toEqual({ "other/rangeTooLong": 1 })
	expect(pass.leadSession).toBeUndefined()
	await resolveOpenLeads(input)
	expect(requests).toHaveLength(7)
})

test("a correction names every rule that the session has failed, also in the fresh conversation", async () => {
	// Cite an unseen line of the store and a long range in turn.
	const input = openLeads("app")
	const unseenReport = { ...REPORT, relatedSites: [{ path: STORE_PATH, line: 412 }] }
	const requests = answerWith((_, turn) => toReportTurn(turn > 3 ? REPORT : turn === 2 ? LONG_REPORT : unseenReport))
	await resolveOpenLeads(input)
	const unseenCitation = { field: "relatedSites", problem: "unseenCitation", lines: [412] }
	const explanation = expect.any(String)
	const corrections = requests.slice(1, 3).map(({ messages }) => JSON.parse(messages[1]?.content ?? ""))
	expect(corrections).toEqual([
		{ verificationFailure: unseenCitation, explanation, repeated: false },
		{
			verificationFailure: "rangeTooLong",
			explanation,
			earlierFailures: [{ verificationFailure: unseenCitation, explanation }],
			repeated: false,
			correctionStep: 2,
		},
	])
	// Expect the last failed rule first and the other one behind it.
	expect(requests[3]?.messages[0]?.content).toMatch(/"verificationFailure":\{.*"earlierFailures":\[.*"rangeTooLong"/)
	expect(input.decisions.app?.outcome).toBe("accepted")
})

test("a corrected answer after two equal failures settles without a tool call", async () => {
	const input = openLeads("app")
	// Send the corrected report as the third answer in a row.
	const requests = answerWith((_, turn) => toReportTurn(turn < 3 ? LONG_REPORT : REPORT))
	await resolveOpenLeads(input)
	expect(requests).toHaveLength(3)
	expect(input.decisions.app?.outcome).toBe("accepted")
	expect(input.options.pass.findings).toMatchObject([{ filePath: APP_PATH, startLine: 280, endLine: 290 }])
	expect(input.options.pass.usage.endedLeadSessions).toBeUndefined()
})

test("new lines and new search results start the count again, and the turn limit still ends the lead", async () => {
	// Read ten new lines or search for new text between two refused answers.
	const input = openLeads("app")
	const requests = answerWith((_, turn) => {
		if (turn % 2) {
			return toReportTurn(LONG_REPORT)
		}
		// Alternate between the read and the search.
		return turn % 4
			? toToolTurn("readFile", { path: STORE_PATH, startLine: turn * 10, endLine: turn * 10 + 9 })
			: toToolTurn("searchText", { text: `session${turn}` })
	})
	// End at the turn limit, although every second turn adds evidence.
	await resolveOpenLeads(input)
	expect(requests).toHaveLength(30)
	expect(input.decisions.app?.isLeadSessionEnded).toBe(true)
	// Expect one conversation: the first message, 15 corrections and 14 tool calls with their results.
	expect(requests.at(-1)?.messages).toHaveLength(44)
})

test("a repeated read or search is no new evidence", async () => {
	// Repeat one read and one search between the refused answers.
	const input = openLeads("app")
	const requests = answerWith((_, turn) => {
		if (turn % 3 === 0) {
			return toReportTurn(LONG_REPORT)
		}
		// Ask for the same nine lines and the same text each time.
		return turn % 3 === 1
			? toToolTurn("readFile", { path: STORE_PATH, startLine: 1, endLine: 9, repeat: true })
			: toToolTurn("searchText", { text: "session" })
	})
	await resolveOpenLeads(input)
	// The first two calls add evidence before any answer.
	expect(requests).toHaveLength(18)
	expect(input.decisions.app?.isLeadSessionEnded).toBe(true)
})

test("a fresh conversation shows every line that the earlier one read", async () => {
	// Cite a line of the store that only the first conversation read.
	const input = openLeads("app")
	const rejection = { id: 0, reason: "The store is separate.", lines: [{ path: STORE_PATH, line: 412 }] }
	const requests = answerWith((_, turn) => {
		if (turn === 1) {
			return toToolTurn("readFile", { path: STORE_PATH, startLine: 410, endLine: 414 })
		}
		// Repeat a refused report until the session starts again.
		return turn < 5 ? toReportTurn(LONG_REPORT) : toStubTextTurn(JSON.stringify([rejection]))
	})
	await resolveOpenLeads(input)
	// Expect the line in the first message of the fresh conversation only.
	expect(requests).toHaveLength(5)
	expect(requests[0]?.messages[0]?.content).not.toContain("const session411")
	expect(requests[4]?.messages).toHaveLength(1)
	expect(requests[4]?.messages[0]?.content).toContain('[412,"const session411 = 411"]')
	expect(input.decisions.app).toMatchObject({ outcome: "rejected", lines: [{ path: STORE_PATH, line: 412 }] })
})

test("a verdict lists each different tool call of both conversations", async () => {
	const input = openLeads("app")
	const search = { name: "searchText", input: { text: "session411" } }
	const folderList = { name: "listFolder", input: { path: "" } }
	const rejection = { id: 0, reason: "One owner", lines: [{ path: APP_PATH, line: 285 }] }
	answerWith((_, turn) => {
		// Search twice, repeat a refused report until the session starts again, and list a folder.
		if (turn < 3) {
			return toToolTurn(search.name, search.input)
		}
		if (turn < 6) {
			return toReportTurn(LONG_REPORT)
		}
		// Settle the lead after the folder.
		return turn === 6 ? toToolTurn(folderList.name, folderList.input) : toStubTextTurn(JSON.stringify([rejection]))
	})
	await resolveOpenLeads(input)
	// Expect every file's revision too, which an earlier release compares.
	const digest = expect.any(String)
	expect(input.decisions.app).toMatchObject({
		outcome: "rejected",
		evidence: {
			sessionToolCalls: [
				{ ...search, digest },
				{ ...folderList, digest },
			],
			searchScope: digest,
		},
	})
	expect(input.decisions.app?.evidence.sessionToolCalls).toHaveLength(2)
})

test("a session that an earlier release began lists no tool calls, because the first ones are unknown", async () => {
	const { input } = openOlderSession(STRUCTURE_LEAD_TYPE)
	answerWith((_, turn) => (turn < 2 ? toToolTurn("searchText", { text: "session411" }) : toReportTurn(REPORT)))
	await resolveOpenLeads(input)
	expect(input.decisions.app).toMatchObject({ outcome: "accepted", evidence: { searchScope: expect.any(String) } })
	expect(input.decisions.app?.evidence.sessionToolCalls).toBeUndefined()
})

test("the counts survive a restart, and a saved session without counts starts at zero", async () => {
	// Restart from the saved state after every response.
	const input = openLeads("app")
	const { options, decisions } = input
	let savedSession = ""
	options.savePass = async () => {
		savedSession = JSON.stringify({ messages: options.pass.messages, leadSession: options.pass.leadSession })
		throw Error("Restarted")
	}
	// Go on from the saved session six times.
	const requests = answerWith(() => toReportTurn(LONG_REPORT))
	for (let turn = 1; turn <= 6; turn++) {
		await expect(resolveOpenLeads(input)).rejects.toThrow("Restarted")
		Object.assign(options.pass, { leadSession: undefined }, JSON.parse(savedSession))
	}
	expect(requests).toHaveLength(6)
	expect(decisions.app?.isLeadSessionEnded).toBe(true)

	// Resume a session in the format of the version without the counts.
	const olderInput = openLeads("app")
	const { pass } = olderInput.options
	const conversation = { role: "user" as const, content: '{"verificationFailure":"reportEvidence","repeated":true}' }
	const evidence = { hashes: {}, queries: [], seen: [{ path: APP_PATH, line: 285 }] }
	const identity = Bun.SHA256.hash(JSON.stringify(["app"]), "hex")
	const leadSession = { identity, evidence, lastFailure: "reportEvidence", corrected: true }
	Object.assign(pass, { leadSession, messages: [{ role: "user", content: "The first message" }, conversation] })
	// Refuse two more answers before the corrected one.
	const olderRequests = answerWith((_, turn) => toReportTurn(turn < 3 ? LONG_REPORT : REPORT))
	await resolveOpenLeads(olderInput)
	expect(olderRequests.map(({ messages }) => messages[0]?.content)).toEqual(Array(3).fill("The first message"))
	expect(olderInput.decisions.app?.outcome).toBe("accepted")
})

test("a session that the version without limits saved after hundreds of refusals ends after six more", async () => {
	// Repeat a report with too many lines, about a page and about a file's structure.
	for (const leadType of [PAGE_LEAD_TYPE, STRUCTURE_LEAD_TYPE]) {
		const { input, savedMessages } = openOlderSession(leadType)
		const { options, decisions } = input
		const { subject, findingType } = leadType
		// Go on from the saved conversation, and end without a new read.
		const requests = answerWith(() => toReportTurn({ ...LONG_REPORT, subject, findingType }))
		await resolveOpenLeads(input)
		expect(requests).toHaveLength(6)
		// Expect the saved conversation first and the exact rule from the next request on.
		expect(requests[0]?.messages).toEqual(savedMessages)
		expect(requests[1]?.messages[1]?.content).toStartWith('{"verificationFailure":"rangeTooLong"')
		expect(decisions.app).toMatchObject({ outcome: "unresolved", isLeadSessionEnded: true })
		expect(options.pass.usage.endedLeadSessions).toEqual({ "other/rangeTooLong": 1 })
		expect(options.pass.step).toBe(466)
	}
})

test("a session accepts a page report in a project without components", async () => {
	const { input } = openOlderSession(PAGE_LEAD_TYPE)
	const { subject, findingType } = PAGE_LEAD_TYPE
	const requests = answerWith(() => toReportTurn({ ...REPORT, subject, findingType }))
	await resolveOpenLeads(input)
	// Expect one more answer to settle the lead.
	expect(requests).toHaveLength(1)
	expect(input.decisions.app?.outcome).toBe("accepted")
	expect(input.options.pass.findings[0]).toMatchObject({ filePath: APP_PATH, findingType })
})

test("the next Inspection asks once more about a lead that a session left open", async () => {
	const input = openLeads("app")
	const requests = answerWith((_, turn) => toReportTurn(turn < 7 ? LONG_REPORT : REPORT))
	await resolveOpenLeads(input)
	expect(input.decisions.app?.isLeadSessionEnded).toBe(true)
	// Go on from the saved pass as the next Inspection does.
	const { pass } = input.options
	pass.leadDecisions = input.decisions
	prepareResume({ pass, architecture: null, rechecks: null }, { inheritedCents: 0 })
	await resolveOpenLeads(input)
	expect(requests).toHaveLength(7)
	expect(input.decisions.app?.outcome).toBe("accepted")
})

test("name why an answer without a verdict does not count", async () => {
	// Send every kind of answer that the verifier cannot decide on.
	const answers = [
		toStubTextTurn("I need more lines."),
		toStubTextTurn("[]"),
		toStubTextTurn(JSON.stringify([{ id: 0, read: [{ path: STORE_PATH, startLine: 1, endLine: 5 }] }])),
		toStubTextTurn("[{", "max_tokens"),
		toStubTextTurn("", "refusal"),
		toStubTextTurn(JSON.stringify([{ id: 0, reason: "No lines" }])),
	]
	const input = openLeads("app")
	const requests = answerWith((_, turn) => answers[turn - 1] ?? toRejectionTurn())
	await resolveOpenLeads(input)
	expect(requests).toHaveLength(6)
	const corrections = [1, 2, 4, 5].map((index) => JSON.parse(requests[index]?.messages.at(-1)?.content ?? ""))
	expect(corrections.map((correction) => correction.verificationFailure)).toEqual([
		"jsonArray",
		"missingId",
		"cutOffAnswer",
		"modelRefusal",
	])
	expect(requests[3]?.messages[0]?.content).toContain('"verificationFailure":"useReadTool"')
	expect(input.options.pass.usage.endedLeadSessions).toEqual({ "other/verdictFields": 1 })
})

test("an answer of a wrong model never counts, and an ended session names the public model alone", async () => {
	// Send a report that every check accepts from three models. Only the second one may decide.
	for (const [modelId, countedName] of [
		["claude-haiku-5-5", "claude-haiku-5-5/unexpectedModel"],
		["anthropic/claude-opus-5-6", undefined],
		["acme-private-deployment", "other/unexpectedModel"],
	] as const) {
		const input = openLeads("app")
		const requests = answerWith(() => {
			// Record the serving model as a completed call does.
			Object.assign(inspectionCallContext.getStore() ?? {}, { completed: { modelId } })
			return toReportTurn(REPORT)
		})
		// Let Opus decide, as for an Inspection that the platform pays.
		const context = { inspectionKind: "quality", inspectionModel: "anthropicStandard", inspectionPayer: "platform" }
		await inspectionCallContext.run(context as InspectionCallContext, () => resolveOpenLeads(input))
		// Expect six answers of a wrong model, and one of the right model.
		expect(requests).toHaveLength(countedName ? 6 : 1)
		expect(input.decisions.app?.outcome).toBe(countedName ? "unresolved" : "accepted")
		expect(input.options.pass.usage.endedLeadSessions).toEqual(countedName && { [countedName]: 1 })
	}
})

// One open Quality lead for each id: one on the app file's line 285, one on the first line of the store. The first
// message shows all of the app file and none of the store.
function openLeads(...ids: ("app" | "store")[]): SessionInput {
	const toSource = (name: string): string =>
		Array.from({ length: 683 }, (_, i) => `const ${name}${i} = ${i}`).join("\n")
	const snapshotFiles = new Map([
		[APP_PATH, toSource("route")],
		[STORE_PATH, toSource("session")],
	])
	const sourceRead = toTestSourceRead({
		files: [...snapshotFiles.keys()].map((path) => toTestSourceReaderFile(path, { lines: 683 })),
	})
	const pass = toFreshInspectionFindingPass(100)
	pass.scopePathsBySubject = { structure: [...snapshotFiles.keys()] }

	// Leave each lead open after its first judgment.
	const lead: Omit<LocatedLead, "id" | "path" | "line"> = {
		kind: "quality",
		subject: "structure",
		findingType: "mixedResponsibilities",
		symbol: "<module>",
		reason: "One file has two responsibilities",
		strength: "strong",
		priority: 1,
	}
	const locations = { app: { path: APP_PATH, line: 285 }, store: { path: STORE_PATH, line: 1 } }
	const evidence = { hashes: {}, queries: [], seen: [] }
	return {
		group: ids.map((id) => ({ ...lead, ...locations[id], id })),
		files: new Map(sourceRead.map.files.map((file) => [file.path, file])),
		notes: new Map(),
		decisions: Object.fromEntries(ids.map((id) => [id, { outcome: "unresolved", evidence }])),
		system: "Check the supplied locations.",
		sessionRule: "Complete the judgment using cited lines.",
		options: {
			pass,
			snapshotFiles,
			modelFiles: snapshotFiles,
			sourceRead,
			inspectionKind: "quality",
			modulePaths: null,
			context: { pages: [], releases: [], costDollars: 0 },
			savePass: async () => {},
		},
	}
}

type LeadType = Pick<LocatedLead, "kind" | "subject" | "findingType">

const PAGE_LEAD_TYPE: LeadType = {
	kind: "performance",
	subject: "frontendRenderingAndBundle",
	findingType: "sequentialPageRequests",
}
const STRUCTURE_LEAD_TYPE: LeadType = { kind: "quality", subject: "structure", findingType: "mixedResponsibilities" }

// Open a session as the version without limits saved it after 460 responses: no count, and a correction that names no
// rule.
function openOlderSession(leadType: LeadType): { input: SessionInput; savedMessages: Request["messages"] } {
	const input = openLeads("app")
	const { options, group } = input
	options.inspectionKind = leadType.kind
	options.pass.scopePathsBySubject = { [leadType.subject]: [APP_PATH, STORE_PATH] }
	Object.assign(group[0] ?? {}, leadType)

	// Save the first message and the last correction.
	const correction = { verificationFailure: "invalidDecision", repeated: true, correctionStep: 459 }
	const savedMessages = [
		{ role: "user", content: "The first message" },
		{ role: "user", content: JSON.stringify(correction) },
	]
	const evidence = { hashes: {}, queries: [], seen: [{ path: APP_PATH, line: 285 }] }
	const identity = Bun.SHA256.hash(JSON.stringify(["app"]), "hex")
	const leadSession = { identity, evidence, lastFailure: identity, corrected: true }
	Object.assign(options.pass, { step: 460, messages: [...savedMessages], leadSession })
	return { input, savedMessages }
}

// Answer each request by its number and return the requests as the model received them.
function answerWith(toTurn: (request: Request, turn: number) => unknown): Request[] {
	const requests: Request[] = []
	stubInspectModel(async (body) => {
		// Copy the request, because the pass goes on changing its messages.
		const request = structuredClone({ messages: body.messages }) as Request
		requests.push(request)
		return toTurn(request, requests.length)
	})
	return requests
}

function toReportTurn(report: object): unknown {
	return toStubTextTurn(JSON.stringify([{ id: 0, report }]))
}

function toRejectionTurn(): unknown {
	return toStubTextTurn(JSON.stringify([{ id: 0, reason: "One owner", lines: [{ path: STORE_PATH, line: 1 }] }]))
}
