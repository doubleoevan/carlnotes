// one query that several functions call is one issue in every count and list. each test runs whole Inspections on a real
// database
import { expect } from "bun:test"
import { db } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import type { StoredCheckpointOptions } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { loadEmailInspectionFindings } from "@carlnotes/pipeline/inspections/inspectionEmailRead"
import { readSymbolLines, toSymbolLinesHash } from "@carlnotes/pipeline/inspections/inspectionFindingFingerprint"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import {
	type FileRequest,
	readSentJudgment,
	toFileReply,
	toOrderFiles,
	toRejection,
	toReport,
} from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { rankInspectionFindings } from "@carlnotes/pipeline/inspections/rankInspectionFindings"
import { and, asc, eq, isNotNull } from "drizzle-orm"
import { toRequestName } from "./findingCheckTestFixtures"
import { testOnDatabase, toMessageResponse } from "./parallelFileReadTestFixtures"
import { inspectFirstCommit, inspectNextCommit, storeEarlierFinding } from "./wholeInspectionTestFixtures"

setUpInspectionRecoveryTests()

// a query without a limit and two functions that call it, beside a large file without a query. the model rejects every
// suspicion in a file with an odd number
const QUERY_PATH = "src/orders1.ts"
const CALLER_PATHS = ["src/orders5.ts", "src/orders7.ts"]
const LARGE_FILE = ["scripts/orders11.ts", toOrderFiles(11).get("src/orders11.ts") ?? ""] as const
const QUERY_FILES = new Map([
	[QUERY_PATH, "export async function orders1() {\n\treturn db.select().from(orders)\n}"],
	...CALLER_PATHS.map((filePath) => [filePath, toCallerText(filePath, "orders1")] as const),
	LARGE_FILE,
])

testOnDatabase("stored issues of one query count once until only the query is fixed", async (options) => {
	const { queryId, callerIds } = await storeQueryFindings(options)
	const mergedFindings = Object.fromEntries(callerIds.map((callerId) => [callerId, queryId]))

	// expect one open issue in the report and in every list, and none that shows up as fixed
	const firstInspection = await inspectFirstCommit(options, QUERY_FILES)
	expect(firstInspection.findingCounts).toMatchObject({ newCount: 0, fixedCount: 0, stillOpenCount: 1 })
	expect(firstInspection.reportCard).toMatchObject({ mergedFindings, severityCounts: { high: 1 } })
	await expectListedPaths(options, [QUERY_PATH])

	// expect the same after a commit that touches none of them
	const nextFiles = new Map(QUERY_FILES).set("scripts/orders13.ts", "export const orders13 = 1")
	const { nextInspection } = await inspectNextCommit(options, nextFiles)
	expect(nextInspection.findingCounts).toMatchObject({ newCount: 0, fixedCount: 0, stillOpenCount: 1 })
	expect(nextInspection.reportCard).toMatchObject({ mergedFindings })
	await expectListedPaths(options, [QUERY_PATH])

	// expect both callers in the lists once a recheck finds a limit in the query and none for them
	const lastInspection = await inspectWithLimit(options, nextFiles, [QUERY_PATH])
	expect(lastInspection.findingCounts).toMatchObject({ fixedCount: 1, stillOpenCount: 2 })
	await expectListedPaths(options, CALLER_PATHS)
})

testOnDatabase("one limit in a query is one fix, although its callers had an issue too", async (options) => {
	await storeQueryFindings(options)
	await inspectFirstCommit(options, QUERY_FILES)
	const nextInspection = await inspectWithLimit(options, QUERY_FILES, [QUERY_PATH, ...CALLER_PATHS])
	expect(nextInspection.findingCounts).toMatchObject({ fixedCount: 1, stillOpenCount: 0 })
	await expectListedPaths(options, [])
})

testOnDatabase("another caller of a reported query adds no issue, in a small read or a full one", async (options) => {
	// expect one issue for a query and its caller, which the model both reports
	const [queryPath, callerPath, nextCallerPath] = ["src/orders2.ts", "src/orders4.ts", "src/orders8.ts"]
	const snapshotFiles = new Map([
		[queryPath, 'export const orders2 = () => db.query("select * from orders")'],
		[callerPath, toCallerText(callerPath, "orders2")],
		LARGE_FILE,
	])
	const firstInspection = await inspectFirstCommit(options, snapshotFiles, {
		toReply: (request) => toQueryReply(request),
	})
	expect(firstInspection.findingCounts).toMatchObject({ newCount: 1, stillOpenCount: 0 })
	expect(await loadStoredPaths(options)).toEqual([queryPath])
	await expectListedPaths(options, [queryPath])

	// expect the same issue after a commit with a second caller. this time the model reports the callers alone, and the
	// recheck of the stored issue confirms it
	snapshotFiles.set(nextCallerPath, toCallerText(nextCallerPath, "orders2"))
	const { nextInspection } = await inspectNextCommit(options, snapshotFiles, {
		toReply: (request) => toQueryReply(request, [queryPath]),
	})
	expect(nextInspection.findingCounts).toMatchObject({ newCount: 0, fixedCount: 0, stillOpenCount: 1 })
	expect(await loadStoredPaths(options)).toEqual([queryPath, nextCallerPath])
	await expectListedPaths(options, [queryPath])

	// expect the same issue from a full read, which reports all three again
	await db
		.update(inspectionRepositories)
		.set({ readBaseline: null })
		.where(eq(inspectionRepositories.topicId, options.topicId))
	const { nextInspection: fullInspection } = await inspectNextCommit(options, snapshotFiles, {
		readMode: "full",
		toReply: (request) => toQueryReply(request),
	})
	expect(fullInspection.findingCounts).toMatchObject({ newCount: 0, fixedCount: 0, stillOpenCount: 1 })
	expect(await loadStoredPaths(options)).toEqual([queryPath, nextCallerPath])
	await expectListedPaths(options, [queryPath])

	// expect no issue once a person dismissed the one in the list, although the model reports a changed caller alone
	const [listedFinding] = await loadEmailInspectionFindings(options.topicId)
	await db
		.update(inspectionFindings)
		.set({ status: "dismissed" })
		.where(eq(inspectionFindings.id, listedFinding?.id ?? ""))
	snapshotFiles.set(callerPath, `${toCallerText(callerPath, "orders2")}\n// the page shows every order`)
	const { nextInspection: lastInspection } = await inspectNextCommit(options, snapshotFiles, {
		toReply: (request) => toQueryReply(request, [queryPath]),
	})
	expect(lastInspection.findingCounts).toMatchObject({ newCount: 0, fixedCount: 0, stillOpenCount: 0 })
	await expectListedPaths(options, [])
})

// store an issue at the query and at each line that calls it, as an earlier Inspection of the same code left them
async function storeQueryFindings(options: StoredCheckpointOptions): Promise<{ queryId: string; callerIds: string[] }> {
	const querySite = { path: QUERY_PATH, line: 2 }
	const storeAtLine = async (filePath: string, line: number): Promise<string> => {
		const symbolRange = { symbolName: toFunctionName(filePath), startLine: line, endLine: line }
		const symbolLines = readSymbolLines({ fileText: QUERY_FILES.get(filePath) ?? "", ...symbolRange })
		const { id } = await storeEarlierFinding(options, {
			...symbolRange,
			filePath,
			focusLine: line,
			severity: "high",
			qualityEvidence: { sites: [{ path: filePath, line }, querySite] },
			symbolLinesHash: toSymbolLinesHash(symbolLines),
		})
		return id
	}
	const queryId = await storeAtLine(querySite.path, querySite.line)
	return { queryId, callerIds: await Promise.all(CALLER_PATHS.map((callerPath) => storeAtLine(callerPath, 3))) }
}

// inspect a commit that limits the query, and let the rechecks find no issue in the given files
async function inspectWithLimit(
	options: StoredCheckpointOptions,
	snapshotFiles: Map<string, string>,
	fixedPaths: string[],
): ReturnType<typeof inspectFirstCommit> {
	// answer each of these rechecks with the line that has the limit
	const limitLine = "return db.select().from(orders).limit(50)"
	const limitedFiles = new Map(snapshotFiles).set(QUERY_PATH, `export async function orders1() {\n\t${limitLine}\n}`)
	const absentReply = {
		mechanismStatus: "absent",
		severity: "high",
		isOnHotPath: true,
		reason: "The query returns 50 orders at most.",
		contradiction: { filePath: QUERY_PATH, line: 2, exactSourceLine: limitLine },
	}
	const { nextInspection } = await inspectNextCommit(options, limitedFiles, {
		toReply: (request) =>
			toRequestName(request) === "recheck" && fixedPaths.some((path) => path.includes(`${request.file}.`))
				? toMessageResponse(JSON.stringify(absentReply))
				: undefined,
	})
	return nextInspection
}

// report every query without a limit, and each caller with the line of the query. reject the suspicions of some files
function toQueryReply(request: FileRequest, rejectedPaths: string[] = []): Response | undefined {
	if (request.kind === "fileRead") {
		return toMessageResponse(String(toFileReply(request)).replaceAll("nPlusOneQuery", "unboundedQuery"))
	}
	if (request.kind !== "judgment" || !request.file.match(/orders[248]$/)) {
		return undefined
	}

	// place each report at the line of its suspicion
	const { leads, anchor } = readSentJudgment(request.body)
	const querySite = { filePath: "src/orders2.ts", symbolName: "orders2", startLine: 1, endLine: 1, focusLine: 1 }
	const verdicts = leads.map((lead) => {
		if (rejectedPaths.includes(anchor.path)) {
			return toRejection(lead.id, "The table has a fixed size", anchor.path)
		}
		// cite the line of the query in every other file
		const leadLines = { startLine: lead.line, endLine: lead.line, focusLine: lead.line }
		const supportingSites = anchor.path === querySite.filePath ? [] : [querySite]
		return { id: lead.id, report: { ...toReport(lead, anchor.path, lead.symbol), ...leadLines, supportingSites } }
	})
	return toMessageResponse(JSON.stringify(verdicts))
}

// expect these files, and no other, in the email and with a rank
async function expectListedPaths({ topicId }: StoredCheckpointOptions, filePaths: string[]): Promise<void> {
	const emailFindings = await loadEmailInspectionFindings(topicId)
	expect(emailFindings.map(({ filePath }) => filePath).toSorted()).toEqual(filePaths)

	// rank as Code Quality does, in one statement
	await rankInspectionFindings({ topicId, inspectionKind: "quality" })
	const rankedFindings = await db
		.select({ filePath: inspectionFindings.filePath })
		.from(inspectionFindings)
		.where(and(eq(inspectionFindings.topicId, topicId), isNotNull(inspectionFindings.severityRank)))
		.orderBy(asc(inspectionFindings.severityRank))
	expect(rankedFindings.map(({ filePath }) => filePath).toSorted()).toEqual(filePaths)
}

// the file of each stored issue, the merged ones included
async function loadStoredPaths({ topicId }: StoredCheckpointOptions): Promise<string[]> {
	const storedFindings = await db.select().from(inspectionFindings).where(eq(inspectionFindings.topicId, topicId))
	return storedFindings.map(({ filePath }) => filePath).toSorted()
}

// a function that returns every row of the query
function toCallerText(filePath: string, queryName: string): string {
	return [
		`import { ${queryName} } from "./${queryName}"`,
		`export async function ${toFunctionName(filePath)}() {`,
		`\treturn (await ${queryName}()).map((items) => items.map(String))`,
		"}",
	].join("\n")
}

// each file has one function with the name of the file
function toFunctionName(filePath: string): string {
	return filePath.replace(/^.*\/|\.ts$/g, "")
}
