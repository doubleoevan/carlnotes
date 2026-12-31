// the finding titles over a stubbed pool and a stubbed model: the titles kept from the call's output, each saved to its
// untitled finding of the Topic, a Topic with no untitled finding making no call, a refused call saving nothing, a
// large read titled in batches of 100, the call on the finding titles alias, and the prompt's fence
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import {
	restoreConnectionPool,
	type SentQuery,
	stubConnectionPool,
	toPlainSentValue,
	toStoredText,
} from "@carlnotes/db/connectionPoolStub"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import { toUntrustedFences } from "@carlnotes/models/prompts/untrustedFenceTestFixtures"
import { stubInspectModel, toStubTextTurn } from "./inspectionModelTestStub"
import {
	buildInspectionFindingTitlesPrompt,
	requestStoppedInspectionTitles,
	toInspectionFindingTitles,
	type UntitledInspectionFinding,
	writeInspectionFindingTitles,
} from "./writeInspectionFindingTitles"

// the Topic's two untitled findings
const UNTITLED_FINDINGS: UntitledInspectionFinding[] = [
	{
		id: "finding-1",
		findingType: "nPlusOneQuery",
		subject: "concurrencyAndJobs",
		filePath: "src/orders.ts",
		mechanism: "Reads each order's customer in its own query.",
	},
	{
		id: "finding-2",
		findingType: "unboundedQuery",
		subject: null,
		filePath: "app/reports/stock.py",
		mechanism: "Loads every warehouse row on each report.",
	},
]

// put the pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// what a run of the step returns and records
type FindingTitlesRun = {
	result: Awaited<ReturnType<typeof writeInspectionFindingTitles>>
	sentQueries: SentQuery[]
	modelRequests: Record<string, unknown>[]
	clearSpy: ReturnType<typeof spyOn>
}

// the step over a pool that holds the untitled findings given and a model that returns the text, with each query, each
// model request, and the page copies' clear recorded
async function runFindingTitlesStep({
	untitledFindings = UNTITLED_FINDINGS,
	modelText,
	inspectionKind = "performance",
	reportSavedBatch,
}: Pick<Parameters<typeof writeInspectionFindingTitles>[0], "reportSavedBatch"> & {
	untitledFindings?: UntitledInspectionFinding[]
	modelText: string | ((request: Record<string, unknown>) => string)
	inspectionKind?: InspectionKind
}): Promise<FindingTitlesRun> {
	// the untitled findings' read, and each title's save, which returns its finding while it has no title
	const untitledRows = untitledFindings.map(({ id, findingType, subject, filePath, mechanism }) => [
		id,
		findingType,
		subject,
		toStoredText(filePath),
		toStoredText(mechanism),
	])

	// the pool returns those rows to the read
	const sentQueries = stubConnectionPool(({ text, values }) => {
		if (text.startsWith('select "id", "finding_type"')) {
			return untitledRows
		}

		// a save names each id twice, and returns it once
		const savedIds = new Set(values.filter((value) => typeof value === "string" && value.startsWith("finding-")))
		return text.startsWith('update "inspection_findings"') ? [...savedIds].map((id) => [id]) : []
	})

	// the page copies' clear, and the model
	const clearSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	const modelRequests: Record<string, unknown>[] = []
	stubInspectModel(async (request) => {
		modelRequests.push(request)
		return toStubTextTurn(typeof modelText === "string" ? modelText : modelText(request))
	})

	// the step
	const writeTitlesResult = await writeInspectionFindingTitles({ topicId: "topic-1", inspectionKind, reportSavedBatch })
	return { result: writeTitlesResult, sentQueries, modelRequests, clearSpy }
}

// a call's two titles of a finding, the shorter one failing its checks unless the test gives one
function toTitlePair(
	id: string,
	title: string,
	shorterTitle = "x".repeat(81),
): { id: string; title: string; shorterTitle: string } {
	return { id, title, shorterTitle }
}

test("the title kept is one line within the limits, of a given finding, with no quote, path, or file name", () => {
	const titles = toInspectionFindingTitles(
		{
			titles: [
				// a title with a line break and a trailing period, and a second pair for the same finding
				toTitlePair("finding-1", "Each order runs\nits own customer query."),
				toTitlePair("finding-1", "A second title"),
				// a finding the call was not given, nine words, 81 characters, a quote, and the file name
				toTitlePair("finding-9", "A finding nobody asked about"),
				toTitlePair("finding-2", "One two three four five six seven eight nine"),
				toTitlePair("finding-2", "x".repeat(81)),
				toTitlePair("finding-2", 'Report runs "SELECT *" on stock'),
				toTitlePair("finding-2", "Stock.py loads every warehouse"),
				// an empty title, then one that passes
				toTitlePair("finding-2", " . "),
				toTitlePair("finding-2", "Report loads every warehouse each time"),
			],
		},
		UNTITLED_FINDINGS,
	)
	expect([...titles.entries()]).toEqual([
		["finding-1", "Each order runs its own customer query"],
		["finding-2", "Report loads every warehouse each time"],
	])
})

test("a title past the limits gives way to the shorter title, and a finding whose titles both fail stays untitled", () => {
	const titles = toInspectionFindingTitles(
		{
			titles: [
				// nine words, then a shorter title that passes
				toTitlePair("finding-1", "Each order runs its own query for its customer", "Each order queries its customer"),
				// both past the limits
				toTitlePair("finding-2", "Report loads every warehouse row on each and every report"),
			],
		},
		UNTITLED_FINDINGS,
	)
	expect([...titles.entries()]).toEqual([["finding-1", "Each order queries its customer"]])
})

test("the step titles the untitled findings on the finding titles alias and saves each to its finding of the Topic", async () => {
	// one title for each finding
	const modelText = JSON.stringify({
		titles: [
			toTitlePair("finding-2", "Report loads every warehouse each time"),
			toTitlePair("finding-1", "Each order runs its own customer query"),
		],
	})
	const { result, sentQueries, modelRequests, clearSpy } = await runFindingTitlesStep({ modelText })

	// one call on the cheap alias, with its cost
	expect(modelRequests).toHaveLength(1)
	expect(modelRequests[0]?.model).toBe("health-inspection-finding-titles")
	expect(result.titledCount).toBe(2)
	expect(result.untitledCount).toBe(2)
	expect(result.dollars).toBeGreaterThan(0)

	// each save sets its title on the Topic's own untitled finding, and the Topic's page copies are cleared
	const saves = sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"'))
	expect(saves).toHaveLength(1)
	const values = saves[0]?.values.slice(0, 4) ?? []
	expect(values.map(toPlainSentValue)).toEqual([
		"finding-2",
		"Report loads every warehouse each time",
		"finding-1",
		"Each order runs its own customer query",
	])
	expect(values[1]).not.toBe(toPlainSentValue(values[1]))
	expect(values[3]).not.toBe(toPlainSentValue(values[3]))
	expect(saves.every(({ text, values }) => text.includes('"title" is null') && values.includes("topic-1"))).toBe(true)
	expect(clearSpy).toHaveBeenCalledWith("topic-1")
})

test("a Topic with every finding titled makes no call, and a refused call saves nothing and clears nothing", async () => {
	// no untitled finding
	const titled = await runFindingTitlesStep({ untitledFindings: [], modelText: "{}" })
	expect(titled.result).toEqual({ titledCount: 0, untitledCount: 0, dollars: 0 })
	expect(titled.modelRequests).toHaveLength(0)
	restoreConnectionPool()
	mock.restore()

	// a result that does not parse is still paid for
	const refused = await runFindingTitlesStep({ modelText: "not json" })
	expect(refused.result.titledCount).toBe(0)
	expect(refused.result.dollars).toBeGreaterThan(0)
	expect(refused.sentQueries.some(({ text }) => text.startsWith("update"))).toBe(false)
	expect(refused.clearSpy).not.toHaveBeenCalled()
})

// the findings of a large read
const LARGE_READ_FINDINGS: UntitledInspectionFinding[] = Array.from({ length: 250 }, (_, findingIndex) => ({
	id: `finding-${findingIndex}`,
	findingType: "unboundedQuery",
	subject: null,
	filePath: "src/orders.ts",
	mechanism: `Loads list ${findingIndex}.`,
}))

// the ids of the findings in a request, in order
function readRequestedIds(request: Record<string, unknown> | undefined): string[] {
	return [...JSON.stringify(request).matchAll(/- (finding-\d+), /g)].map(([, id]) => id ?? "")
}

// a title for each finding in the request but the ids given
function titleRequestedFindings(request: Record<string, unknown>, untitledIds: string[] = []): string {
	const titledIds = readRequestedIds(request).filter((id) => !untitledIds.includes(id))
	return JSON.stringify({ titles: titledIds.map((id) => toTitlePair(id, `List of ${id} has no limit`)) })
}

test("250 findings are titled in three batches, and one whose title fails holds up no other", async () => {
	const { result, sentQueries, modelRequests, clearSpy } = await runFindingTitlesStep({
		untitledFindings: LARGE_READ_FINDINGS,
		modelText: (request) => titleRequestedFindings(request, ["finding-7"]),
	})

	// every finding has its turn once
	expect(modelRequests.map((request) => readRequestedIds(request).length)).toEqual([100, 100, 50])
	expect(modelRequests.flatMap(readRequestedIds)).toEqual(LARGE_READ_FINDINGS.map(({ id }) => id))
	expect(result).toMatchObject({ titledCount: 249, untitledCount: 250 })
	expect(result.dollars).toBeCloseTo(3 * 0.00121)

	// each batch is saved and shown before the next
	expect(sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"'))).toHaveLength(3)
	expect(clearSpy).toHaveBeenCalledTimes(3)
})

test("a batch that titles nothing ends the step, and a call that fails keeps the batches before it", async () => {
	// the second batch gets no usable title
	const stoppedRun = await runFindingTitlesStep({
		untitledFindings: LARGE_READ_FINDINGS,
		modelText: (request) =>
			readRequestedIds(request).includes("finding-100") ? "{}" : titleRequestedFindings(request),
	})
	expect(stoppedRun.modelRequests).toHaveLength(2)
	expect(stoppedRun.result).toMatchObject({ titledCount: 100, untitledCount: 250 })
	restoreConnectionPool()
	mock.restore()

	// a retry loads the findings that still have no title, so the first batch is not asked again
	const requestedIds: string[] = []
	const savedBatches: { titledCount: number; dollars: number }[] = []
	const failedRun = runFindingTitlesStep({
		untitledFindings: LARGE_READ_FINDINGS,
		reportSavedBatch: (savedBatch) => savedBatches.push(savedBatch),
		modelText: (request) => {
			if (readRequestedIds(request).includes("finding-100")) {
				throw new Error("The worker stopped")
			}
			requestedIds.push(...readRequestedIds(request))
			return titleRequestedFindings(request)
		},
	})
	await expect(failedRun).rejects.toThrow("The worker stopped")
	expect(requestedIds).toHaveLength(100)
	expect(savedBatches).toEqual([{ titledCount: 100, dollars: expect.closeTo(0.00121) }])
	restoreConnectionPool()
	mock.restore()
	const resumedRun = await runFindingTitlesStep({
		untitledFindings: LARGE_READ_FINDINGS.slice(100),
		modelText: titleRequestedFindings,
	})
	expect(resumedRun.modelRequests.map((request) => readRequestedIds(request)[0])).toEqual([
		"finding-100",
		"finding-200",
	])
	expect(resumedRun.result).toMatchObject({ titledCount: 150, untitledCount: 150 })
})

test("a stopped read titles every one of its reports", async () => {
	let requestCount = 0
	stubInspectModel(async (request) => {
		requestCount += 1
		return toStubTextTurn(titleRequestedFindings(request))
	})

	// a title for each report by its fingerprint, with the cost of all three calls
	const reports = LARGE_READ_FINDINGS.map(({ id, ...report }) => ({ ...report, fingerprint: id }))
	const { titles, dollars } = await requestStoppedInspectionTitles("performance", reports as never)
	expect(requestCount).toBe(3)
	expect(titles.size).toBe(250)
	expect(titles.get("finding-249")).toBe("List of finding-249 has no limit")
	expect(dollars).toBeCloseTo(3 * 0.00121)

	// a read that reported nothing makes no call
	expect(await requestStoppedInspectionTitles("performance", [])).toEqual({ titles: new Map(), dollars: 0 })
	expect(requestCount).toBe(3)
})

test("the prompt fences each finding's id, type, and mechanism, and names the limits outside the fence", async () => {
	const { prompt } = await buildInspectionFindingTitlesPrompt({
		inspectionKind: "performance",
		inspectionFindings: UNTITLED_FINDINGS,
	})

	// one fence holds both findings' lines
	const fences = toUntrustedFences(prompt)
	expect(fences.map(({ value }) => value)).toEqual([
		[
			"- finding-1, nPlusOneQuery (Concurrency and jobs): Reads each order's customer in its own query.",
			"- finding-2, unboundedQuery (Database queries): Loads every warehouse row on each report.",
		].join("\n"),
	])

	// the kind and the limits are written outside it, with no Security conduct rule
	expect(prompt).toContain("a Performance Health Code Inspection")
	expect(prompt).toContain("at most 8 words and 80 characters")
	expect(prompt).not.toContain("Never write a secret value")
})

test.each(["security", "performance"] as const)(
	"%s titles keep no secret value the model repeats",
	async (inspectionKind) => {
		// a key joined at run time, which the model repeats in a title
		const paymentKey = ["sk", "live", "Q7xMarker9Zk2Lw5Pv8"].join("_")
		const modelText = JSON.stringify({ titles: [toTitlePair("finding-1", `Billing sends ${paymentKey} on charges`)] })
		const { sentQueries, modelRequests } = await runFindingTitlesStep({ modelText, inspectionKind })

		// the shared prompt with the Security conduct rule, and a saved title with the key redacted
		if (inspectionKind === "security") {
			expect(JSON.stringify(modelRequests[0])).toContain("a Security Health Code Inspection")
			expect(JSON.stringify(modelRequests[0])).toContain("Never write a secret value, an exploit")
		}
		const titleSaves = sentQueries.filter(({ text }) => text.startsWith('update "inspection_findings"'))
		const savedValues = titleSaves.flatMap(({ values }) => values.map(toPlainSentValue))
		expect(savedValues).toContain("Billing sends ••••5Pv8 on charges")
		expect(JSON.stringify(savedValues)).not.toContain(paymentKey)
	},
)
