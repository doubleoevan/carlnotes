import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { type InspectionCallContext, inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import * as proxy from "@carlnotes/models/litellmProxy"
import * as fragment from "@carlnotes/models/prompts/fragment"
import { findInspectionFindings } from "./findInspectionFindings"
import {
	createMemoryCheckpointStore,
	type InspectionCheckpoint,
	type InspectionCheckpointStore,
} from "./inspectionCheckpoint"
import { stubInspectModel, toStubTextTurn, toStubUsage } from "./inspectionModelTestStub"
import { PRIVATE_REPOSITORY } from "./packageRepositoryTestFixtures"
import {
	type FileRequest,
	readSentJudgment,
	toFileReply,
	toFileRequest,
	toRejection,
	toReport,
} from "./parallelFileTestFixtures"
import { readSnapshotSource } from "./readAvailableSource"
import { restoreReaderTestSettings, useFixtureBinary } from "./sourceReadTestFixtures"

afterEach(() => {
	mock.restore()
	restoreReaderTestSettings()
})

test("five ended leads in a hundred keep their subject complete, and seven leave it incomplete", async () => {
	for (const [endedLeadCount, coverage, ending] of [
		[5, "read", "finished"],
		[7, "incomplete", "partial"],
	] as const) {
		const { usage, passEnding, requests } = await judgeHundredLeads(endedLeadCount)
		expect(usage).toMatchObject({ dueLeads: 100, unresolvedLeads: endedLeadCount, resolvedLeads: 100 - endedLeadCount })
		expect(usage.bySubject?.databaseQueries?.coverage).toBe(coverage)
		expect(passEnding).toBe(ending)
		// Count every session that ended in one of the files that are judged side by side.
		expect(usage.endedLeadSessions).toEqual({ "other/missingId": endedLeadCount })
		expect(requests.filter(({ kind }) => kind === "session")).toHaveLength(endedLeadCount * 6)
	}
})

test("a restarted pass continues each session at its saved count and starts no ended one again", async () => {
	// Keep the saved state as text, as a stored checkpoint is.
	let savedCheckpoint = ""
	const checkpointStore: InspectionCheckpointStore = {
		read: async () => (savedCheckpoint ? JSON.parse(savedCheckpoint) : null),
		write: async (checkpoint) => {
			savedCheckpoint = JSON.stringify(checkpoint)
		},
	}
	// Stop at the session request after the twentieth, and finish from the saved state.
	const requests: FileRequest[] = []
	const countSessionRequests = (): number => requests.filter(({ kind }) => kind === "session").length
	const stopOnce = (): void => {
		if (countSessionRequests() === 21) {
			throw Error("Restarted")
		}
	}
	// Go on from the saved state after the stop.
	await expect(judgeHundredLeads(7, { checkpointStore, requests, onRequest: stopOnce })).rejects.toThrow("Restarted")
	const { usage } = await judgeHundredLeads(7, { checkpointStore, requests })
	// Expect six answered requests for each of the seven leads, and the stopped one again.
	expect(countSessionRequests()).toBe(43)
	expect(usage.endedLeadSessions).toEqual({ "other/missingId": 7 })
})

test("a pass that the version without limits saved ends every stuck session of its files", async () => {
	// Stop the pass while the first files have an open session.
	const { checkpointStore, stopAtOpenSession } = createOlderCheckpointStore()
	await expect(judgeHundredLeads(7, { checkpointStore, onRequest: stopAtOpenSession })).rejects.toThrow("Restarted")

	// Expect six more answers for each session, and an incomplete subject.
	const { requests, usage, passEnding } = await judgeHundredLeads(7, { checkpointStore })
	expect(requests.filter(({ kind }) => kind === "session")).toHaveLength(42)
	expect(usage.endedLeadSessions).toEqual({ "other/missingId": 7 })
	expect(usage).toMatchObject({ dueLeads: 100, unresolvedLeads: 7, resolvedLeads: 93 })
	expect(passEnding).toBe("partial")
})

test("a page lead of a project without components takes its rule along and becomes a finding", async () => {
	const { requests, inspectionFindings } = await judgePages()
	expect(countPageFindings(inspectionFindings)).toBe(2)
	// Expect the rule in the request of each page, and in no request about another file.
	expect(requests.filter(hasPageRule).map(({ kind, file }) => `${kind} ${file}`)).toEqual([
		"judgment src/page",
		"judgment src/prices",
	])

	// Expect it nowhere in a project with components, because the shared rules explain both types there.
	const componentPass = await judgePages({ otherFiles: COMPONENT_FILES })
	expect(countPageFindings(componentPass.inspectionFindings)).toBe(2)
	expect(componentPass.requests.filter(hasPageRule)).toEqual([])
})

test("the page rule changes the request and the id of a page lead alone, for every kind", async () => {
	const pageRuleText = JSON.stringify(`${await fragment.loadPromptFragment("inspection-page-findings")}\n\n`).slice(
		1,
		-1,
	)
	// Tech Stack has no leads.
	for (const [inspectionKind, otherFiles, changedPagePaths] of [
		["performance", {}, ["src/page.tsx", "src/prices.tsx"]],
		["performance", COMPONENT_FILES, []],
		["quality", {}, []],
		["security", {}, []],
	] as const) {
		// Judge the same files with the rule and without it.
		const pass = await judgePages({ inspectionKind, otherFiles })
		const olderPass = await withoutPageRule(() => judgePages({ inspectionKind, otherFiles }))

		// Expect the same bytes in every request about a file once the rule is taken out of a page's request.
		const requestTexts = listFileRequestTexts(pass.requests)
		expect(requestTexts.filter((text) => text.includes(pageRuleText))).toHaveLength(changedPagePaths.length)
		expect(requestTexts.map((text) => text.replace(pageRuleText, "")).sort()).toEqual(
			listFileRequestTexts(olderPass.requests).sort(),
		)

		// Expect a new id for the one lead of each page that had no rule, and the same id for every other lead.
		const leadDecisions = pass.leadDecisions ?? {}
		const olderLeadDecisions = Object.entries(olderPass.leadDecisions ?? {})
		const changedDecisions = olderLeadDecisions.filter(([id]) => !leadDecisions[id]).map(([, decision]) => decision)
		expect(olderLeadDecisions.length).toBeGreaterThan(0)
		expect(Object.keys(leadDecisions)).toHaveLength(olderLeadDecisions.length)
		expect(changedDecisions.map(({ reason, lines }) => [reason, lines?.[0]?.path]).sort()).toEqual(
			changedPagePaths.map((path) => [UNKNOWN_TYPE_REASON, path]),
		)
	}
})

test("a page lead that was rejected without its rule is asked again alone, and no finding is doubled", async () => {
	for (const [otherFiles, expectedRequests] of [
		[{}, ["judgment src/page sequentialPageRequests", "judgment src/prices sequentialPageRequests"]],
		[COMPONENT_FILES, []],
	] as const) {
		// Save a pass of the version without the rule after its last verdict and before its end.
		let savedCheckpoint = ""
		const checkpointStore: InspectionCheckpointStore = {
			read: async () => (savedCheckpoint ? JSON.parse(savedCheckpoint) : null),
			write: async (checkpoint) => {
				savedCheckpoint = checkpoint.pass.ending ? savedCheckpoint : JSON.stringify(checkpoint)
			},
		}
		const olderPass = await withoutPageRule(() => judgePages({ otherFiles, checkpointStore }))

		// Expect a request about each page lead without the settled lead of its file, and none beside a component.
		const { requests, inspectionFindings } = await judgePages({ otherFiles, checkpointStore })
		expect(listLeadRequests(requests)).toEqual([...expectedRequests])
		expect(countPageFindings(inspectionFindings)).toBe(2)
		// Expect every earlier finding once, and one more for each page that was asked again.
		const fingerprints = new Set(inspectionFindings.map(({ fingerprint }) => fingerprint))
		expect(fingerprints.size).toBe(inspectionFindings.length)
		expect(inspectionFindings).toHaveLength(olderPass.inspectionFindings.length + expectedRequests.length)
	}
})

test("two page leads that were stuck without their rule start fresh and end, and every other session goes on", async () => {
	const pageRequests = ["judgment src/page sequentialPageRequests", "judgment src/prices sequentialPageRequests"]
	const querySessions = ["orders1", "src/page", "src/prices"].map((file) => `session ${file} unboundedQuery`)
	for (const [openFindingType, openSessionCount, sessionRequests] of [
		["sequentialPageRequests", 2, []],
		["nPlusOneQuery", 1, ["session orders1 nPlusOneQuery"]],
		["unboundedQuery", 3, querySessions],
	] as const) {
		// Stop the version without the rule after hundreds of refused answers.
		const { checkpointStore, stopAtOpenSession } = createOlderCheckpointStore(openSessionCount)
		const olderPass = withoutPageRule(() =>
			judgePages({ openFindingType, checkpointStore, onRequest: stopAtOpenSession }),
		)
		await expect(olderPass).rejects.toThrow("Restarted")

		// Expect one more answer for each open lead and a finding for each page.
		const { requests, usage, inspectionFindings } = await judgePages({ checkpointStore })
		expect(listLeadRequests(requests)).toEqual([...pageRequests, ...sessionRequests])
		expect(usage).toMatchObject({ dueLeads: 6, unresolvedLeads: 0 })
		expect(countPageFindings(inspectionFindings)).toBe(2)
		// Expect no message of the refused conversation in a page's request.
		const pageJudgments = requests.filter(({ kind }) => kind === "judgment")
		expect(pageJudgments.map(({ body }) => (body.messages as unknown[]).length)).toEqual([1, 1])
	}
})

// Keep a pass as text, and return it as the version without limits saved it.
function createOlderCheckpointStore(openSessionCount = 1): {
	checkpointStore: InspectionCheckpointStore
	stopAtOpenSession: (request: FileRequest) => void
} {
	let savedCheckpoint = ""
	const checkpointStore: InspectionCheckpointStore = {
		read: async () => (savedCheckpoint ? toOlderCheckpoint(savedCheckpoint) : null),
		write: async (checkpoint) => {
			savedCheckpoint = JSON.stringify(checkpoint)
		},
	}
	// Stop at the next request of a session once the saved pass has the given number of open ones.
	const stopAtOpenSession = ({ kind }: FileRequest): void => {
		if (kind === "session" && savedCheckpoint.split('"leadSession"').length > openSessionCount) {
			throw Error("Restarted")
		}
	}
	return { checkpointStore, stopAtOpenSession }
}

// Rewrite the open sessions of a saved pass as the version without limits kept them after hundreds of responses: no
// count, and a correction that names no rule.
function toOlderCheckpoint(savedCheckpoint: string): InspectionCheckpoint {
	const checkpoint: InspectionCheckpoint = JSON.parse(savedCheckpoint)
	const { pass } = checkpoint
	const openSessions = Object.values(pass.openFileJudgments ?? {}).filter(({ leadSession }) => leadSession)
	expect(openSessions.length).toBeGreaterThan(0)
	pass.step += 900
	for (const openSession of openSessions) {
		// Keep only that version's fields and its last message.
		const { identity, evidence } = openSession.leadSession ?? {}
		const correction = { verificationFailure: "invalidDecision", repeated: true, correctionStep: pass.step }
		const leadSession = { identity, evidence, lastFailure: "0".repeat(64), corrected: true }
		const messages = [openSession.messages[0], { role: "user", content: JSON.stringify(correction) }]
		Object.assign(openSession, { leadSession, messages })
	}
	return checkpoint
}

type JudgeOptions = {
	checkpointStore?: InspectionCheckpointStore
	requests?: FileRequest[]
	onRequest?: (request: FileRequest) => void
}

// Read and judge a hundred files with one lead each. The model never decides on the leads of the first files and rejects
// every other lead.
async function judgeHundredLeads(
	undecidedLeadCount: number,
	{ checkpointStore = createMemoryCheckpointStore(), requests = [], onRequest = () => {} }: JudgeOptions = {},
): Promise<Awaited<ReturnType<typeof findInspectionFindings>> & { requests: FileRequest[] }> {
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-fable-5-2")
	stubInspectModel(async (body) => {
		const request = toFileRequest(structuredClone(body))
		requests.push(request)
		onRequest(request)
		// Answer the reads of the files as their fixtures do.
		const { kind, file } = request
		if (kind === "other" || kind === "fileRead") {
			return { ...toStubTextTurn(String(toFileReply(request))), usage: toStubUsage() }
		}
		const lines = [{ path: `src/${file}.ts`, line: 1 }]
		const isUndecided = Number(file.replace("orders", "")) <= undecidedLeadCount
		return toStubTextTurn(JSON.stringify(isUndecided ? [] : [{ id: 0, reason: "The list has a fixed size", lines }]))
	})

	// Give each file one query in a loop.
	const orderNames = Array.from({ length: 100 }, (_, i) => `orders${i + 1}`)
	const snapshotFiles = new Map(
		orderNames.map((name) => [`src/${name}.ts`, `export const ${name} = list.map((order) => db.query(order))`]),
	)
	return { ...(await inspectFiles({ inspectionKind: "performance", snapshotFiles, checkpointStore })), requests }
}

type InspectFilesOptions = {
	inspectionKind: InspectionKind
	snapshotFiles: Map<string, string>
	checkpointStore: InspectionCheckpointStore
}

// Read and judge the files as a whole pass does.
async function inspectFiles({
	inspectionKind,
	snapshotFiles,
	checkpointStore,
}: InspectFilesOptions): ReturnType<typeof findInspectionFindings> {
	return findInspectionFindings({
		useFileNotes: true,
		fixturePair: { notes: new Map() },
		inspectionKind,
		snapshotFiles,
		repository: PRIVATE_REPOSITORY,
		sourceRead: await readSnapshotSource({ snapshotFiles, inspectionKind }),
		treeEntries: [...snapshotFiles].map(([path, text]) => ({ path, size: text.length })),
		context: { releases: [], pages: [], costDollars: 0 },
		modulePaths: null,
		reservedCents: 53000,
		checkpointStore,
	})
}

// the first words of the rule for the two page finding types
const PAGE_RULE_START = "This request can also use the two finding types below"
// the model's reason for a type that its instructions do not name
const UNKNOWN_TYPE_REASON = "The instructions do not allow this type"
const COMPONENT_FILES = { "src/Price.vue": "<template><p>{{ price }}</p></template>" }

// the leads that the reader gives each file besides its own one
const SHARED_LEADS = [
	{ kind: "performance", findingType: "unboundedQuery", subject: "databaseQueries" },
	{ kind: "quality", findingType: "mixedResponsibilities", subject: "structure" },
	{ kind: "security", findingType: "queryInjection", subject: "injection" },
].map((lead) => ({ ...lead, line: 1, strength: "strong", reason: "One lead of this type" }))

type JudgePagesOptions = Omit<JudgeOptions, "requests"> & {
	inspectionKind?: InspectionKind
	otherFiles?: Record<string, string>
	// the type whose leads get no verdict
	openFindingType?: string
}

// Read and judge two pages that each wait for two requests in order, beside a module with a query in a loop.
async function judgePages({
	inspectionKind = "performance",
	otherFiles = {},
	openFindingType,
	checkpointStore = createMemoryCheckpointStore(),
	onRequest = () => {},
}: JudgePagesOptions = {}): Promise<Awaited<ReturnType<typeof findInspectionFindings>> & { requests: FileRequest[] }> {
	useFixtureBinary()
	spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
	// Record each request before its reply.
	const requests: FileRequest[] = []
	stubInspectModel(async (body) => {
		const request = toFileRequest(structuredClone(body))
		requests.push(request)
		onRequest(request)
		return toStubTextTurn(toPageReply(request, openFindingType))
	})
	// Add the given files to the pages and their module.
	const pageText = "export async function loadPage() {\n\tawait fetch('/stock')\n\treturn await fetch('/prices')\n}"
	const ordersText = "export const orders1 = list.map((order) => db.query(order))"
	const pageFiles = { "src/page.tsx": pageText, "src/prices.tsx": pageText, "src/orders1.ts": ordersText }
	const snapshotFiles = new Map(Object.entries({ ...pageFiles, ...otherFiles }))
	// Bind the reads to Opus, which Security requires.
	const callContext = {
		role: "finder",
		inspectionKind,
		inspectionModel: "anthropicStandard",
		inspectionPayer: "platform",
		includesSecurity: true,
		save: async () => {},
	} as unknown as InspectionCallContext
	const pass = await inspectionCallContext.run(callContext, () =>
		inspectFiles({ inspectionKind, snapshotFiles, checkpointStore }),
	)
	return { ...pass, requests }
}

// Run a pass as the version without the page rule did.
async function withoutPageRule<T>(judge: () => Promise<T>): Promise<T> {
	const { loadPromptFragment } = fragment
	const fragmentSpy = spyOn(fragment, "loadPromptFragment").mockImplementation(async (name, variables) =>
		name === "inspection-page-findings" ? "" : loadPromptFragment(name, variables),
	)
	return judge().finally(() => fragmentSpy.mockRestore())
}

// Answer as the model does: report the queries without a limit and the pages' waits, but reject a type that the
// instructions do not name. Reject every other lead, and leave out the leads of the open type.
function toPageReply(request: FileRequest, openFindingType?: string): string {
	const { kind, body } = request
	if (kind === "other") {
		return String(toFileReply(request))
	}
	// Add the shared leads to each file's note.
	if (kind === "fileRead") {
		const notes = JSON.parse(String(toFileReply(request))) as { leads: object[] }[]
		return JSON.stringify(notes.map((note) => ({ ...note, leads: [...note.leads, ...SHARED_LEADS] })))
	}
	// Leave out the leads that get no verdict.
	const { leads, anchor } = readSentJudgment(body)
	const answeredLeads = leads.filter(({ findingType }) => findingType !== openFindingType)
	const verdicts = answeredLeads.map((lead) => {
		// Reject a type that the instructions leave out.
		if (!JSON.stringify(body.system).includes(lead.findingType)) {
			return toRejection(lead.id, UNKNOWN_TYPE_REASON, anchor.path)
		}
		// Report the waits at the page's first request.
		const report = toReport(lead, anchor.path, lead.symbol)
		if (lead.findingType === "sequentialPageRequests") {
			return { id: lead.id, report: { ...report, startLine: 2, endLine: 2, focusLine: 2 } }
		}
		// Report the query without a limit at the first line.
		return lead.findingType === "unboundedQuery"
			? { id: lead.id, report }
			: toRejection(lead.id, "The work has a fixed size", anchor.path)
	})
	return JSON.stringify(verdicts)
}

function countPageFindings(inspectionFindings: { findingType: string }[]): number {
	return inspectionFindings.filter(({ findingType }) => findingType === "sequentialPageRequests").length
}

// List each request about leads by its kind, its file and the types that it asks about.
function listLeadRequests(requests: FileRequest[]): string[] {
	const leadRequests = requests.filter(({ kind }) => kind !== "other" && kind !== "fileRead")
	const requestLabels = leadRequests.map(({ kind, file, body }) => {
		const findingTypes = readSentJudgment(body).leads.map(({ findingType }) => findingType)
		return `${kind} ${file} ${findingTypes.join(" ")}`
	})
	// Sort the labels, because the files are judged side by side.
	return requestLabels.sort()
}

// List each request about a file as text, without the random name of its fences.
function listFileRequestTexts(requests: FileRequest[]): string[] {
	return requests
		.filter(({ kind }) => kind !== "other")
		.map(({ body }) => JSON.stringify(body).replace(/untrusted-data-[0-9a-f-]+/g, "untrusted-data"))
}

function hasPageRule({ body }: FileRequest): boolean {
	return JSON.stringify(body).includes(PAGE_RULE_START)
}
