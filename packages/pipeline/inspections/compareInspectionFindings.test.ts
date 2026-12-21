// the comparison's transaction over a stubbed pool: it takes the Topic's row lock for no key update before it reads,
// writes a new finding, its event, and the counts, clears the Topic's page copies, and a second call writes nothing
import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { restoreConnectionPool, type SentQuery, stubConnectionPool } from "@carlnotes/db/connectionPoolStub"
import { inspectionFindings } from "@carlnotes/db/schema/inspections"
import * as visitorPageCaches from "@carlnotes/db/visitorPageCaches"
import {
	type CompareInspectionFindingsOptions,
	compareInspectionFindings,
	gradeInspection,
} from "./compareInspectionFindings"
import { toInspectionFindingFingerprint } from "./inspectionFindingFingerprint"
import * as readAvailableSource from "./readAvailableSource"
import { restoreReaderTestSettings, useMissingReaderBinary } from "./sourceReadTestFixtures"

// one report over a one-file snapshot
const REPORT_FIELDS = {
	filePath: "api/orders.ts",
	symbolName: "listOrders",
	findingType: "unboundedFanOut" as const,
	startLine: 1,
	endLine: 1,
	focusLine: 1,
	mechanism: "Loads every order at once.",
	fix: "Page the orders.",
	impact: "high" as const,
	severity: "high" as const,
	isOnHotPath: true,
	subject: "concurrencyAndJobs" as const,
	fixEffort: "small" as const,
	fixSketch: null,
}
const REPORT = {
	...REPORT_FIELDS,
	fingerprint: toInspectionFindingFingerprint({ inspectionKind: "performance", ...REPORT_FIELDS }),
}

test("a reader gap without area evidence cannot earn a grade", () => {
	// Compare missing coverage with an explicit record of a completed legacy pass.
	const partial = {
		inspectionKind: "quality",
		isPartial: true,
		findings: [],
		gaps: [{ reason: "reader" as const }],
		inspectedLineCount: 0,
		fixedCount: 0,
	} as const
	const options = { ...partial, findings: [], gaps: [...partial.gaps] }
	expect(gradeInspection(options)).toMatchObject({ score: null, issueCount: 0, coverageLabel: "0 of 7 areas finished" })
	expect(gradeInspection({ ...options, unfinishedSubjects: [], inspectedLineCount: 40 }).score).toBe(100)
})

test("a carried issue cannot turn an empty control into a graded area", () => {
	const issue = {
		...REPORT_FIELDS,
		status: "open" as const,
		findingType: "unboundedModelSpend" as const,
		subject: "aiCalls" as const,
		isNotInspected: true,
	}
	const options = { inspectionKind: "performance" as const, findings: [issue], inspectedLineCount: 1000, fixedCount: 0 }
	// Check both the legacy inference and a known empty set from this read.
	expect(gradeInspection(options).ungradedSubjects).toContainEqual({ subject: "aiCalls", reason: "noEvidence" })
	const explicit = gradeInspection({
		...options,
		findings: [{ ...issue, isNotInspected: false }],
		subjectsWithInspectionFindingCandidates: new Set(),
	})
	expect(explicit.ungradedSubjects).toContainEqual({ subject: "aiCalls", reason: "noEvidence" })
})

// put the pool and every spy back
afterEach(() => {
	restoreConnectionPool()
	mock.restore()
})

// the comparison over a pool whose Inspection row has the written time and counts given
async function compare(
	writtenRow: unknown[],
	inspectionKind = "performance",
	report = REPORT,
	passOptions: Partial<CompareInspectionFindingsOptions> = {},
): Promise<{ sentQueries: SentQuery[]; clearSpy: unknown }> {
	// the Inspection's row, the Topic's lock, and the written time, with no stored finding
	const sentQueries = stubConnectionPool(({ text }) => {
		if (text.includes("for no key update")) {
			return [["topic-1"]]
		}

		// Return the interim state and package coverage with the locked counts.
		if (text.startsWith('select "findings_written_at"')) {
			return [[writtenRow[0], false, writtenRow[1], null]]
		}
		return text.startsWith('select "topic_id"')
			? [["topic-1", inspectionKind, "abc1234", "2026-12-02 12:00:00+00"]]
			: []
	})

	// the page copies' clear, then the comparison
	const clearSpy = spyOn(visitorPageCaches, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	const options = { inspectionId: "inspection-1", reports: [report], recheckResults: {} }
	await compareInspectionFindings({
		...options,
		...passOptions,
		snapshotFiles: new Map([["api/orders.ts", "x"]]),
		treePaths: new Set(),
	})
	return { sentQueries, clearSpy }
}

test("the comparison locks the Topic before it reads, then writes the finding, its event, and the counts", async () => {
	// the lock comes before the stored findings are read
	const { sentQueries, clearSpy } = await compare([null, null])
	const lockIndex = sentQueries.findIndex(({ text }) => text.includes("for no key update"))
	const readIndex = sentQueries.findIndex(({ text }) => text.includes('from "inspection_findings"'))
	expect(lockIndex).toBeGreaterThanOrEqual(0)
	expect(readIndex).toBeGreaterThan(lockIndex)

	// Commit the episode's finding IDs before stamping the report as published.
	const writes = sentQueries.filter(({ text }) => text.startsWith("insert") || text.startsWith("update"))
	expect(writes.map(({ text }) => text.split(" ").slice(0, 3).join(" "))).toEqual([
		'insert into "inspection_findings"',
		'insert into "inspection_finding_events"',
		'insert into "inspection_steps"',
		'update "inspections" set',
	])
	expect(writes[2]?.values).toContain("report-chapter-findings")
	// Check the public totals after saving the private selection.
	expect(writes[3]?.values).toContain(
		JSON.stringify({ newCount: 1, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 }),
	)
	expect(clearSpy).toHaveBeenCalledWith("topic-1")
})

test("a second call finds the written time and writes nothing", async () => {
	// the counts the first call wrote are on the row
	const counts = { newCount: 1, fixedCount: 0, stillOpenCount: 0, reopenedCount: 0 }
	const { sentQueries, clearSpy } = await compare(["2026-12-02 13:00:00+00", counts])
	expect(sentQueries.some(({ text }) => text.startsWith("insert") || text.startsWith("update"))).toBe(false)
	expect(clearSpy).not.toHaveBeenCalled()
})

test("the subjects that the finding pass saved spare the comparison a source read of its own", async () => {
	const readSpy = spyOn(readAvailableSource, "readSnapshotSource")
	await compare([null, null], "performance", REPORT, {
		applicableSubjects: { subjectsWithInspectionFindingCandidates: ["concurrencyAndJobs"], emptySubjects: [] },
	})
	expect(readSpy).not.toHaveBeenCalled()
})

test("a comparison with a missing binary reads its subjects from a degraded map and writes the counts", async () => {
	// the comparison reads the snapshot again because the pass saved no subjects
	useMissingReaderBinary()
	try {
		const { sentQueries } = await compare([null, null])
		expect(sentQueries.some(({ text }) => text.startsWith('update "inspections" set'))).toBe(true)

		// the degraded read is recorded on the Inspection
		const degradedSourceReadStepInsert = sentQueries.find(
			({ text, values }) =>
				text.startsWith('insert into "inspection_steps"') && values.includes("source-reader-degraded"),
		)
		expect(degradedSourceReadStepInsert?.values).toEqual(expect.arrayContaining(["inspection-1", "topic-1"]))
	} finally {
		restoreReaderTestSettings()
	}
})

test("a resumed Tech Stack checkpoint cannot insert a historical fixture finding", async () => {
	// An older checkpoint may have been written when eval projects were still selected.
	const report = { ...REPORT, filePath: "evals/inspection-findings/repositories/shop/package.json" }
	const { sentQueries } = await compare([null, null], "upgrades", report)
	expect(sentQueries.some(({ text }) => text.startsWith('insert into "inspection_findings"'))).toBe(false)
})

test("Performance types and supporting sites round-trip with the existing encrypted columns", () => {
	// Text enum values follow the contract without rewriting historical data.
	for (const type of INSPECTION_KINDS.performance.findingTypes) {
		expect(inspectionFindings.findingType.enumValues).toContain(type)
	}
	for (const subject of INSPECTION_KINDS.performance.subjects) {
		expect(inspectionFindings.subject.enumValues).toContain(subject)
	}

	// The stored evidence contains file and line only, never the cited source.
	const evidence = {
		sites: [
			{ path: "src/ask.ts", line: 9 },
			{ path: "infra/proxy.yml", line: 4 },
		],
	}
	const column = inspectionFindings.qualityEvidence
	const encrypted = column.mapToDriverValue(evidence)
	expect(String(encrypted)).not.toContain("src/ask.ts")
	expect(column.mapFromDriverValue(encrypted)).toEqual(evidence)
})
