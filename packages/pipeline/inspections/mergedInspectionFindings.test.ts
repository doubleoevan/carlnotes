import { describe, expect, test } from "bun:test"
import type { InspectionRecheckResult } from "./inspectionCheckpoint"
import { toChanges, toCounts, toReport, toStored } from "./inspectionFindingChangeTestFixtures"
import { toWrittenInspectionFindings } from "./inspectionReportCard"

// the reports of a query and of two places that call the function around it
const QUERY_REPORT = toReport({ symbolName: "load", severity: "medium", impact: "low", isOnHotPath: false })
const CALLER_REPORT = toReport({ symbolName: "listOrders", severity: "high", impact: "low", isOnHotPath: false })
const PAGE_REPORT = toReport({ symbolName: "orders", severity: "low", impact: "high", isOnHotPath: true })
// the same three as stored findings, each with its symbol as its id
const [QUERY, CALLER, PAGE] = [QUERY_REPORT, CALLER_REPORT, PAGE_REPORT].map((report) => ({
	...toStored("open"),
	...report,
	id: report.symbolName,
})) as [StoredFinding, StoredFinding, StoredFinding]
type StoredFinding = ReturnType<typeof toStored> & typeof QUERY_REPORT

// both places repeat the query, by fingerprint and by id
const REPEATED_QUERIES = { [CALLER.fingerprint]: QUERY.fingerprint, [PAGE.fingerprint]: QUERY.fingerprint }
const MERGED_FINDINGS = { [CALLER.id]: QUERY.id, [PAGE.id]: QUERY.id }
const ABSENT: InspectionRecheckResult = { mechanismStatus: "absent", isCut: false }

describe("findings that repeat another one", () => {
	test("count once and raise the finding at the query to the highest severity", () => {
		const storedFindings = [CALLER, QUERY, PAGE]
		const changes = toChanges({ storedFindings, repeatedQueries: REPEATED_QUERIES })
		expect(changes.mergedFindings).toEqual(MERGED_FINDINGS)
		expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
		expect(changes.events).toEqual([])
		expect(toWrittenInspectionFindings({ storedFindings, changes })).toMatchObject([
			{ id: QUERY.id, status: "open", severity: "high", impact: "high", isOnHotPath: true },
		])
	})

	test("add no new issue if a pass reports one of them for the first time", () => {
		const changes = toChanges({
			storedFindings: [QUERY],
			reports: [CALLER_REPORT],
			repeatedQueries: REPEATED_QUERIES,
		})
		expect(changes.mergedFindings).toEqual({ [changes.inserts[0]?.id ?? ""]: QUERY.id })
		expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
	})

	test("stay merged in a later Inspection that finds no new repeat", () => {
		const changes = toChanges({ storedFindings: [QUERY, CALLER, PAGE], lastMergedFindings: MERGED_FINDINGS })
		expect(changes.mergedFindings).toEqual(MERGED_FINDINGS)
		expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
	})

	test("are issues of their own again once only the query is fixed", () => {
		const storedFindings = [QUERY, CALLER, PAGE]
		const changes = toChanges({
			storedFindings,
			recheckResults: { [QUERY.id]: ABSENT },
			lastMergedFindings: MERGED_FINDINGS,
			repeatedQueries: REPEATED_QUERIES,
		})
		expect(changes.mergedFindings).toBeUndefined()
		expect(changes.counts).toEqual(toCounts({ fixedCount: 1, stillOpenCount: 2 }))
		expect(toWrittenInspectionFindings({ storedFindings, changes })).toHaveLength(3)
	})

	test("count as one fix if the query is fixed with them", () => {
		const changes = toChanges({
			storedFindings: [QUERY, CALLER, PAGE],
			recheckResults: { [QUERY.id]: ABSENT, [CALLER.id]: ABSENT, [PAGE.id]: ABSENT },
			lastMergedFindings: MERGED_FINDINGS,
		})
		expect(changes.mergedFindings).toEqual(MERGED_FINDINGS)
		expect(changes.counts).toEqual(toCounts({ fixedCount: 1 }))
	})

	test("are issues of their own again if a finished pass reports them without the query", () => {
		const options = {
			storedFindings: [QUERY, CALLER],
			reports: [CALLER_REPORT],
			lastMergedFindings: { [CALLER.id]: QUERY.id },
		}
		expect(toChanges(options).mergedFindings).toBeUndefined()
		expect(toChanges(options).counts).toEqual(toCounts({ stillOpenCount: 2 }))
		// an interim report has not looked for repeats yet
		expect(toChanges({ ...options, interim: true }).mergedFindings).toEqual(options.lastMergedFindings)
	})

	test("stay out if a person dismissed the finding at the query, which keeps its severity", () => {
		const changes = toChanges({
			storedFindings: [{ ...QUERY, status: "dismissed" }, CALLER],
			repeatedQueries: REPEATED_QUERIES,
		})
		expect(changes.mergedFindings).toEqual({ [CALLER.id]: QUERY.id })
		expect(changes.counts).toEqual(toCounts({}))
		expect(changes.updates).toEqual([])
	})

	test("raise the finding that stays if the one at the query was merged too", () => {
		const storedFindings = [QUERY, CALLER, PAGE]
		const changes = toChanges({
			storedFindings,
			lastMergedFindings: { [QUERY.id]: PAGE.id },
			repeatedQueries: { [CALLER.fingerprint]: QUERY.fingerprint },
		})
		expect(changes.mergedFindings).toEqual({ [CALLER.id]: QUERY.id, [QUERY.id]: PAGE.id })
		expect(toWrittenInspectionFindings({ storedFindings, changes })).toMatchObject([{ id: PAGE.id, severity: "high" }])
	})

	test("never merge into each other", () => {
		const changes = toChanges({
			storedFindings: [QUERY, CALLER],
			lastMergedFindings: { [QUERY.id]: CALLER.id },
			repeatedQueries: REPEATED_QUERIES,
		})
		expect(changes.mergedFindings).toEqual({ [CALLER.id]: QUERY.id })
		expect(changes.counts).toEqual(toCounts({ stillOpenCount: 1 }))
	})
})
