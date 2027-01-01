// The files and the model replies of the tests that read and judge many files. Each order file fills a batch of its own
// and queries a database in a loop. A reply depends on its request alone, so any order of replies has the same result.
import { ARCHITECTURE_TEXT } from "./findInspectionFindingsTestFixtures"
import type { InspectionSourceRead } from "./inspectionSourceRead"

export type FileRequestKind = "fileRead" | "judgment" | "followUp" | "session" | "other"
export type FileRequest = {
	kind: FileRequestKind
	// The first test file that the request shows, such as orders3.
	file: string
	body: Record<string, unknown>
}
export type FileReply = string | Record<string, unknown>[]
type SentLead = { id: number; line: number; symbol: string; findingType: string; subject: string }
type SentJudgment = { leads: SentLead[]; anchor: { path: string }; otherReportsAtAnchor?: unknown[] }
type SentFile = { id: number; declarations: number[]; source: string }

// A worker and the rollout that restarts it. The worker's report lands in the rollout's file.
export const WORKER_FILES = new Map([
	["src/worker.ts", "export function sendMail() { return new Worker('mail', deliver) }"],
	["infra/restart.yaml", "run: kubectl rollout restart deployment/mail"],
])

// A page that loads a price for each item and the module that loads it. Both report the page's loop.
export const LOOP_FILES = new Map([
	["src/page.ts", "import { loadPrice } from './prices'\nitems.map(loadPrice)"],
	["src/prices.ts", "export const loadPrice = (item) => db.query(item)"],
])

/**
 * Links the page to its module in a read of these files. The tests' source reader links no files.
 */
export function linkLoopFiles(sourceRead: InspectionSourceRead): InspectionSourceRead {
	const [pagePath = "", modulePath = ""] = LOOP_FILES.keys()
	const loopFileLinks = new Map([
		[pagePath, { references: [modulePath] }],
		[modulePath, { callers: [pagePath] }],
	])
	for (const mapFile of sourceRead.map.files) {
		Object.assign(mapFile, loopFileLinks.get(mapFile.path))
	}
	return sourceRead
}

/**
 * Returns numbered source files that are each too large to share a batch.
 */
export function toOrderFiles(fileCount: number): Map<string, string> {
	return new Map(
		Array.from({ length: fileCount }, (_, i) => {
			const orderName = `orders${i + 1}`
			const ruleLines = Array.from({ length: 380 }, (_, line) => `// ${orderName} rule ${line} ${"x".repeat(60)}`)
			return [
				`src/${orderName}.ts`,
				[`export const ${orderName} = list.map((order) => db.query(order))`, ...ruleLines].join("\n"),
			] as const
		}),
	)
}

// Returns whether the first judgment of an order file asks for lines and its follow-up stays open. That is every
// third file. The other files settle on their first judgment.
function needsToolSession(file: string): boolean {
	return toFileNumber(file) % 3 === 0
}

/**
 * Names what a model request asks for and the file that it is about.
 */
export function toFileRequest(body: Record<string, unknown>): FileRequest {
	const requestText = toFirstText(body)
	const file = JSON.stringify(body.messages).match(/orders\d+|src\/(?:worker|page|prices)|infra\/restart/)?.[0] ?? ""
	if (!requestText.includes('{"leads":')) {
		return { kind: findLine(requestText, '[{"id":') ? "fileRead" : "other", file, body }
	}
	// Tell the three requests about leads apart.
	if (body.tools) {
		return { kind: "session", file, body }
	}
	return { kind: requestText.includes('"followUp":') ? "followUp" : "judgment", file, body }
}

/**
 * Returns the leads and the file that a request about leads shows.
 */
export function readSentJudgment(body: Record<string, unknown>): SentJudgment {
	return JSON.parse(findLine(toFirstText(body), '{"leads":') ?? "")
}

/**
 * Returns the files that a request for notes shows.
 */
export function readSentFiles(body: Record<string, unknown>): SentFile[] {
	return JSON.parse(findLine(toFirstText(body), '[{"id":') ?? "[]")
}

/**
 * Returns the reply to a request: the text of the answer, or the tools that it calls.
 */
export function toFileReply({ kind, file, body }: FileRequest): FileReply {
	// Return the architecture or the notes of a batch.
	if (kind === "other") {
		return ARCHITECTURE_TEXT
	}
	if (kind === "fileRead") {
		return JSON.stringify(toFileNotes(readSentFiles(body)))
	}
	// Settle the worker, its rollout and the page's loop on their first judgment.
	const judgment = readSentJudgment(body)
	if (file === "src/page" || file === "src/prices") {
		return JSON.stringify(judgment.leads.map((lead) => ({ id: lead.id, report: toLoopReport(lead) })))
	}
	if (!file.startsWith("orders")) {
		return JSON.stringify(judgment.leads.map((lead) => toWorkerVerdict(file, lead, judgment)))
	}

	// Leave every third file open until its tool session has read the file.
	const { leads, anchor } = judgment
	if (needsToolSession(file) && kind === "judgment") {
		return JSON.stringify(leads.map(({ id }) => ({ id, read: [{ path: anchor.path, startLine: 1, endLine: 2 }] })))
	}
	if (kind === "followUp") {
		return "[]"
	}
	// Read the file on the first turn of a session and answer on the second.
	if (kind === "session" && (body.messages as unknown[]).length === 1) {
		return [{ type: "tool_use", id: crypto.randomUUID(), name: "readFile", input: { path: anchor.path } }]
	}
	return JSON.stringify(leads.map((lead) => toOrderVerdict(file, lead, anchor.path)))
}

// Report the loop of every even file and reject the others.
function toOrderVerdict(file: string, lead: SentLead, path: string): Record<string, unknown> {
	if (toFileNumber(file) % 2) {
		return toRejection(lead.id, "The list has a fixed size", path)
	}
	return { id: lead.id, report: toReport(lead, path, lead.symbol) }
}

// Report the page's loop with the query that it repeats. The module's own report counts only after the page's.
function toLoopReport(lead: SentLead): Record<string, unknown> {
	const [pagePath = "", modulePath = ""] = LOOP_FILES.keys()
	const querySite = { filePath: modulePath, symbolName: "loadPrice", startLine: 1, endLine: 1, focusLine: 1 }
	const report = { ...toReport(lead, pagePath, "<module>"), supportingSites: [querySite] }
	return { ...report, startLine: 2, endLine: 2, focusLine: 2 }
}

// Report the rollout for the worker. Reject the rollout's own lead with a reason that names the worker's report.
function toWorkerVerdict(
	file: string,
	lead: SentLead,
	{ anchor, otherReportsAtAnchor }: SentJudgment,
): Record<string, unknown> {
	const [workerPath = "", rolloutPath = ""] = WORKER_FILES.keys()
	if (lead.findingType !== "deployInterruptsLongWork") {
		return toRejection(lead.id, "Another service watches the queue", anchor.path)
	}
	// Cite a line that the rollout does not have first. The correction lists the other reports at the same line.
	if (file === "src/worker" || !otherReportsAtAnchor) {
		const line = file === "src/worker" ? 1 : 9
		const workerSite = { filePath: workerPath, symbolName: "sendMail", startLine: line, endLine: line, focusLine: line }
		const report = { ...toReport(lead, rolloutPath, "<module>"), supportingSites: [workerSite] }
		return { id: lead.id, report: { ...report, controlCheckExplanation: "No drain time is set." } }
	}
	return toRejection(lead.id, `The worker has ${otherReportsAtAnchor.length} report at this line`, anchor.path)
}

/**
 * Returns a rejection that cites the first line of a file.
 */
export function toRejection(id: number, reason: string, path: string): Record<string, unknown> {
	return { id, reason, lines: [{ path, line: 1 }] }
}

/**
 * Returns a report of a lead at the first line of a file.
 */
export function toReport(
	{ findingType, subject }: SentLead,
	filePath: string,
	symbolName: string,
): Record<string, unknown> {
	return {
		filePath,
		symbolName,
		findingType,
		subject,
		startLine: 1,
		endLine: 1,
		focusLine: 1,
		mechanism: "The work runs once for each row.",
		fix: "Do the work once for the page.",
		impact: "high",
		severity: "high",
		isOnHotPath: true,
		fixEffort: "small",
	}
}

// Describe every declaration and report one lead for each file.
function toFileNotes(files: SentFile[]): Record<string, unknown>[] {
	return files.map(({ id, declarations, source }) => {
		// Judge the rollout after every other file.
		const strength = source.includes("kubectl") ? "weak" : "strong"
		const line = /items\.map|await fetch/.test(source) ? 2 : 1
		return {
			id,
			facts: declarations.map((line) => ({ line, purpose: "List orders", operations: [], flows: [], packages: [] })),
			leads: [{ kind: "performance", ...toLead(source), strength, line }],
		}
	})
}

// Find a query in a loop, two requests in order, or work that a rollout interrupts.
function toLead(source: string): { findingType: string; subject: string; reason: string } {
	if (source.includes("db.query") || source.includes("items.map")) {
		return { findingType: "nPlusOneQuery", subject: "databaseQueries", reason: "One query for each order" }
	}
	// Tell a page from a rollout by its requests.
	if (source.includes("await fetch")) {
		return { findingType: "sequentialPageRequests", subject: "frontendRenderingAndBundle", reason: "Two waits" }
	}
	return { findingType: "deployInterruptsLongWork", subject: "capacityAndDeploys", reason: "A restart stops the work" }
}

function toFileNumber(file: string): number {
	return Number(file.replace("orders", ""))
}

function toFirstText({ messages }: Record<string, unknown>): string {
	const content = (messages as { content: unknown }[])[0]?.content
	return typeof content === "string" ? content : ""
}

function findLine(requestText: string, lineStart: string): string | undefined {
	return requestText.split("\n").find((line) => line.startsWith(lineStart))
}
