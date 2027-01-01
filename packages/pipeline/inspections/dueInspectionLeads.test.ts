// the leads that a small Inspection asks again. each test reads a repository in full, changes some files, plans the
// small read and runs it with the verdicts of the full one
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import * as dueInspectionLeads from "./dueInspectionLeads"
import type { LeadDecisions } from "./inspectionLeads"
import { decideInspectionRead } from "./inspectionReadDecision"
import { type LeadRun, runLeadPass, type TestToolCall } from "./leadPassTestFixtures"
import { readTestSource, TEST_READ_FIELDS, TEST_READ_INPUT } from "./sourceReadTestFixtures"

// a large file without a lead keeps every change small enough for a small read
const PADDING_FILES = new Map([["history.txt", " ".repeat(40_000)]])
// a worker, a model call and a query in a loop, each in a file of its own, and settings that limit none of them
const WORKER_LEAD = "src/mail.ts unwatchedQueue"
const MODEL_CALL_LEAD = "src/reply.ts modelCallWithoutDeadline"
const SHOP_FILES = new Map([
	...PADDING_FILES,
	["src/mail.ts", 'import { Worker } from "bullmq"\nexport const mail = new Worker("mail", send)'],
	["src/reply.ts", 'import { generateText } from "ai"\nexport const reply = (prompt) => generateText({ prompt })'],
	["src/orders.ts", "export const orders = ids.map((id) => db.query(id)) // suspect nPlusOneQuery"],
	["config/app.yaml", "title: Shop"],
])

// the files that a commit adds or edits with their new texts, and the ones that it deletes
type FileEdits = Record<string, string | undefined>

afterEach(() => {
	mock.restore()
})

// read the repository in full
function runFullPass(
	inspectionKind: InspectionKind,
	files: Map<string, string>,
	toolCalls?: TestToolCall[],
): Promise<LeadRun> {
	return runLeadPass({ inspectionKind, files, sourceRead: readTestSource(files, inspectionKind), toolCalls })
}

// read every file before a commit, and return the leads that the small read of the commit asks again
async function listLeadsAskedAgain(
	inspectionKind: InspectionKind,
	files: Map<string, string>,
	edits: FileEdits,
): Promise<string[]> {
	return listLeadsAfterCommit({ inspectionKind, files, edits, earlierRun: await runFullPass(inspectionKind, files) })
}

type ListLeadsAfterCommitOptions = {
	inspectionKind: InspectionKind
	files: Map<string, string>
	edits: FileEdits
	earlierRun: LeadRun
}

// run the small read of a commit, and return the leads that it asks again in path order
async function listLeadsAfterCommit({
	inspectionKind,
	files,
	edits,
	earlierRun,
}: ListLeadsAfterCommitOptions): Promise<string[]> {
	// add, edit and delete files as the commit does
	const changedFiles = new Map(files)
	for (const [filePath, fileText] of Object.entries(edits)) {
		if (fileText === undefined) {
			changedFiles.delete(filePath)
		} else {
			changedFiles.set(filePath, fileText)
		}
	}

	// select the files as the plan of a read with notes does
	const sourceRead = readTestSource(changedFiles, inspectionKind)
	const readDecision = decideInspectionRead({
		...TEST_READ_INPUT,
		previous: { ...TEST_READ_FIELDS, map: earlierRun.map },
		current: sourceRead.map,
		usesFileNotes: true,
	})
	expect(readDecision).toMatchObject({ mode: "incremental", reasons: [] })
	const selectedPaths = readDecision.paths
	const nextRun = await runLeadPass({ inspectionKind, files: changedFiles, sourceRead, earlierRun, selectedPaths })

	// every other lead keeps its verdict
	expect(nextRun.pass.usage.dueLeads).toBe(nextRun.judgedLeads.length)
	return nextRun.judgedLeads.sort()
}

test.each<[string, FileEdits, string[]]>([
	["no change", {}, []],
	["a file that no lead is judged beside", { "src/notes.ts": "export const notes = []" }, []],
	["a new file with a queue limit", { "compose.yaml": "QUEUE_LIMIT: 100" }, [WORKER_LEAD]],
	["a settings file that gains a deadline", { "config/app.yaml": "model_timeout: 30" }, [WORKER_LEAD, MODEL_CALL_LEAD]],
	["a deleted settings file", { "config/app.yaml": undefined }, [WORKER_LEAD]],
])("%s asks again only the leads that are judged beside it", async (_change, edits, askedAgain) => {
	expect(await listLeadsAskedAgain("performance", SHOP_FILES, edits)).toEqual(askedAgain)
})

test("a new limit asks again a worker whose file has a lead that hides every limit", async () => {
	// judge the worker with a query, which may see no settings file
	const files = new Map(SHOP_FILES).set(
		"src/mail.ts",
		`${SHOP_FILES.get("src/mail.ts")}\nids.map((id) => db.query(id)) // suspect nPlusOneQuery`,
	)
	expect(await listLeadsAskedAgain("performance", files, { "compose.yaml": "QUEUE_LIMIT: 100" })).toEqual([WORKER_LEAD])
})

test("a settings file that the worker's question only names asks again once it is gone", async () => {
	// fill the lines beside the worker with six of eight settings files
	const settings = Array.from({ length: 40 }, (_, i) => `title${i}: ${"x".repeat(70)}`).join("\n")
	const settingsPaths = Array.from({ length: 8 }, (_, i) => `config/settings${i + 1}.yaml`)
	const files = new Map([...SHOP_FILES, ...settingsPaths.map((filePath) => [filePath, settings] as const)])
	files.delete("config/app.yaml")

	// change a file that is shown, then one that is only named, and delete that one
	const listForEdit = (edits: FileEdits): Promise<string[]> => listLeadsAskedAgain("performance", files, edits)
	expect(await listForEdit({ "config/settings1.yaml": "title: Shop" })).toEqual([WORKER_LEAD])
	expect(await listForEdit({ "config/settings8.yaml": "title: Shop" })).toEqual([])
	expect(await listForEdit({ "config/settings8.yaml": undefined })).toEqual([WORKER_LEAD])
})

test("a new file that an import now finds asks again the leads of the importer", async () => {
	// import a file that the repository doesn't have
	const ordersText = `import "./totals"\n${SHOP_FILES.get("src/orders.ts")}`
	const files = new Map(SHOP_FILES).set("src/orders.ts", ordersText)
	const edits = { "src/totals.ts": "export const totals = []" }
	expect(await listLeadsAskedAgain("performance", files, edits)).toEqual(["src/orders.ts nPlusOneQuery"])
})

test("a changed helper asks again its caller behind a re-export, and not the importer of that caller", async () => {
	const files = new Map([
		...PADDING_FILES,
		["lib/prices/format.ts", 'export const formatPrice = (price) => "$" + price'],
		["lib/index.ts", 'export * from "./prices/format"'],
		[
			"ui/summary.ts",
			'import { formatPrice } from "../lib"\nids.map((id) => db.query(formatPrice(id))) // suspect nPlusOneQuery',
		],
		["ui/page.ts", 'import "./summary"\nids.map((id) => db.query(id)) // suspect nPlusOneQuery'],
	])
	const edits = { "lib/prices/format.ts": 'export const formatPrice = (price) => price + " USD"' }
	expect(await listLeadsAskedAgain("performance", files, edits)).toEqual(["ui/summary.ts nPlusOneQuery"])
})

// two folders with a guide of their own. the guide of the orders has one line that is too long to show
const ORDERS_LEAD = "orders/list.ts brokenWrittenRule"
const GUIDED_FILES = new Map([
	...PADDING_FILES,
	["orders/AGENTS.md", `Name the noun.\n${"Limit each query. ".repeat(200)}`],
	["orders/list.ts", "const rows = [] // suspect brokenWrittenRule"],
	["users/AGENTS.md", "Name the noun."],
	["users/list.ts", "const rows = [] // suspect brokenWrittenRule"],
])

test.each<[string, FileEdits, string[]]>([
	[
		"a guide line that fits into the question only now",
		{ "orders/AGENTS.md": "Name the noun.\nLimit each query." },
		[ORDERS_LEAD],
	],
	["a guide line that still doesn't fit", { "orders/AGENTS.md": `Name the noun.\n${"Limit it. ".repeat(400)}` }, []],
	["a shown guide line", { "orders/AGENTS.md": "Name the verb." }, [ORDERS_LEAD]],
])("%s asks again only the leads in the folder of the guide", async (_change, edits, askedAgain) => {
	expect(await listLeadsAskedAgain("quality", GUIDED_FILES, edits)).toEqual(askedAgain)
})

// a package that is judged with a command, whose subject may not see the code that names the package
const PACKAGE_LEADS = ["package.json missingOrBrokenCommand", "package.json unusedDependency"]
const PACKAGE_FILES = new Map([
	...PADDING_FILES,
	["package.json", '{\n"description": "suspect missingOrBrokenCommand",\n"dependencies": {\n"left-pad": "1.3.0"\n}\n}'],
	...Array.from({ length: 6 }, (_, i) => [`src/pad${i}.ts`, "// left-pad was here"] as const),
	["web/README.md", "The shop uses left-pad"],
])

test("a quiet repository keeps the verdict on a package that the judge looked up in every file", async () => {
	const { judgedLeads } = await runFullPass("quality", PACKAGE_FILES)
	expect(judgedLeads.sort()).toEqual(PACKAGE_LEADS)
	expect(await listLeadsAskedAgain("quality", PACKAGE_FILES, {})).toEqual([])
})

test("a changed line that names a package asks again, also after six others that the request can't show", async () => {
	const edits = { "web/README.md": "The shop needs left-pad" }
	expect(await listLeadsAskedAgain("quality", PACKAGE_FILES, edits)).toEqual(PACKAGE_LEADS)
})

// a query in a loop whose judge looks around in the repository before its verdict. it is judged beside no other file
const SEARCHED_LEAD = "src/orders.ts nPlusOneQuery"
const REPORT_TEXT = "export const report = () => db.query(1)\nexport const title = 1"
const SEARCHED_FILES = new Map([
	...PADDING_FILES,
	["lib/report.ts", REPORT_TEXT],
	["lib/totals.ts", "export const totals = () => db.query(2)"],
	["src/orders.ts", "export const orders = ids.map((id) => db.query(id)) // suspect nPlusOneQuery"],
])
const toSearch = (input: object): TestToolCall => ({ name: "searchText", input })
const toFolderList = (path: string): TestToolCall => ({ name: "listFolder", input: { path } })
const MAP_LOOKUP: TestToolCall = { name: "readMap", input: { prefix: "lib/" } }
const MISSING_FILE_READ: TestToolCall = { name: "readFile", input: { path: "lib/limits.ts" } }
// a new file that the subject of the lead may see
const LIMITS_TEXT = "export const limits = () => db.query(4) // createIndex"

test.each<[string, TestToolCall, FileEdits, boolean]>([
	// a folder list counts by its names
	["a longer file of a listed folder", toFolderList("lib"), { "lib/report.ts": `${REPORT_TEXT}\n// done` }, false],
	["a new file below a folder of the list", toFolderList(""), { "lib/limits.ts": LIMITS_TEXT }, false],
	["a new file of a listed folder", toFolderList("lib"), { "lib/limits.ts": LIMITS_TEXT }, true],
	["a folder that was missing", toFolderList("jobs"), { "jobs/limits.ts": LIMITS_TEXT }, true],
	// a search counts by its paths and lines
	["a line above a match", toSearch({ text: "db.query" }), { "lib/report.ts": `// report\n${REPORT_TEXT}` }, false],
	["another matching line", toSearch({ text: "db.query" }), { "lib/totals.ts": "db.query(3)" }, true],
	["a match that is gone", toSearch({ text: "db.query" }), { "lib/totals.ts": undefined }, true],
	// a search is repeated in the files of the lead's subject, from the same match on
	["a first match", toSearch({ text: "createIndex" }), { "lib/limits.ts": LIMITS_TEXT }, true],
	["a match that the subject may not see", toSearch({ text: "createIndex" }), { "README.md": "createIndex()" }, false],
	["a match after the page", toSearch({ text: "db.query", limit: 1 }), { "lib/totals.ts": "db.query(3)" }, false],
	["a match on a later page", toSearch({ text: "db.query", offset: 1 }), { "lib/totals.ts": "db.query(3)" }, true],
	// the map counts by the rows that it showed
	["a moved declaration", MAP_LOOKUP, { "lib/report.ts": `// report\n${REPORT_TEXT}` }, false],
	["a new declaration", MAP_LOOKUP, { "lib/report.ts": `${REPORT_TEXT}\nexport const limit = 1` }, true],
	// a file read counts if it found no file
	["a file that was missing", MISSING_FILE_READ, { "lib/limits.ts": LIMITS_TEXT }, true],
])("%s asks a judge again only if its own tool call shows it", async (_change, toolCall, edits, isAskedAgain) => {
	// expect no question without the tool call, so that only the call can ask the lead again
	const options = { inspectionKind: "performance", files: SEARCHED_FILES, edits } as const
	expect(await listLeadsAskedAgain("performance", SEARCHED_FILES, edits)).toEqual([])
	const earlierRun = await runFullPass("performance", SEARCHED_FILES, [toolCall])
	expect(await listLeadsAfterCommit({ ...options, earlierRun })).toEqual(isAskedAgain ? [SEARCHED_LEAD] : [])
})

test("a verdict of an earlier release that used a tool is asked again after any change", async () => {
	// leave the verdict as that release saves it, without the list of its tool calls
	const earlierRun = await runFullPass("performance", SEARCHED_FILES, [toSearch({ text: "db.query" })])
	for (const { evidence } of Object.values(earlierRun.prior.leadDecisions ?? {})) {
		expect(evidence.sessionToolCalls).toHaveLength(1)
		evidence.sessionToolCalls = undefined
	}

	// change nothing, and then a file that the judge has not seen
	const options = { inspectionKind: "performance", files: SEARCHED_FILES, earlierRun } as const
	expect(await listLeadsAfterCommit({ ...options, edits: {} })).toEqual([])
	expect(await listLeadsAfterCommit({ ...options, edits: { "web/page.css": "b {}" } })).toEqual([SEARCHED_LEAD])
})

test("other jobs run before each tool call that the small read makes again", async () => {
	// choose the leads of a small read whose judge made three tool calls
	const selectSpy = spyOn(dueInspectionLeads, "selectDueLeads")
	const toolCalls = [toSearch({ text: "db.query" }), toFolderList("lib"), MAP_LOOKUP]
	const earlierRun = await runFullPass("performance", SEARCHED_FILES, toolCalls)
	await listLeadsAfterCommit({ inspectionKind: "performance", files: SEARCHED_FILES, edits: {}, earlierRun })
	const selectOptions = selectSpy.mock.lastCall?.[0] as Parameters<typeof dueInspectionLeads.selectDueLeads>[0]

	// make the same choice again beside a job that counts its turns
	let turnCount = 0
	let nextTurn = setImmediate(function countTurn() {
		turnCount++
		nextTurn = setImmediate(countTurn)
	})
	const { dueLeads } = await dueInspectionLeads.selectDueLeads(selectOptions)
	clearImmediate(nextTurn)

	// expect all three calls, because each one still shows the same
	expect(dueLeads).toEqual([])
	expect(turnCount).toBeGreaterThanOrEqual(toolCalls.length)
})

// run the small read of the shop after no file has changed
function runQuietPass(earlierRun: LeadRun, earlierAttemptDecisions?: LeadDecisions): Promise<LeadRun> {
	const shopRead = { inspectionKind: "performance", files: SHOP_FILES, sourceRead: readTestSource(SHOP_FILES) } as const
	return runLeadPass({ ...shopRead, earlierRun, selectedPaths: [], earlierAttemptDecisions })
}

test("a file whose note is gone asks its leads again, because the new note can describe it differently", async () => {
	const earlierRun = await runFullPass("performance", SHOP_FILES)
	earlierRun.fixturePair.notes.clear()
	const { judgedLeads } = await runQuietPass(earlierRun)
	expect(judgedLeads.sort()).toEqual(earlierRun.judgedLeads.sort())
})

test("a lead that an earlier release left open and that is no longer due keeps its last verdict", async () => {
	// let the release before this one leave the first lead open and judge the others again
	const earlierRun = await runFullPass("performance", SHOP_FILES)
	const lastDecisions = Object.entries(earlierRun.pass.leadDecisions ?? {})
	const earlierAttemptDecisions: LeadDecisions = Object.fromEntries(
		lastDecisions.map(([leadId, decision], i) => [
			leadId,
			i ? { ...decision, reason: "Read twice" } : { outcome: "unresolved", evidence: decision.evidence },
		]),
	)

	// ask none of them again, and keep the newer verdicts
	const nextRun = await runQuietPass(earlierRun, earlierAttemptDecisions)
	const lastDecisionOnOpenLead = Object.fromEntries(lastDecisions.slice(0, 1))
	expect(nextRun.judgedLeads).toEqual([])
	expect(nextRun.pass.leadDecisions).toEqual({ ...earlierAttemptDecisions, ...lastDecisionOnOpenLead })
})
