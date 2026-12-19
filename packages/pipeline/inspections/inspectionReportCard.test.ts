// the report card's score: penalty points by severity, the hot path's and a reopening's multipliers, the density over the
// lines in units of 10,000 raised to 0.8, which findings count, the dismissed ones, each subject's row, and the findings as the comparison writes them
import { expect, test } from "bun:test"
import {
	haveMatchingInspectionCoverage,
	inspectionModelNote,
	inspectionReportCardResponse,
	type StoredInspectionReportCard,
} from "@carlnotes/contracts/inspectionReportCards"
import { INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import { toFreshInspectionFindingPass } from "./inspectionCheckpoint"
import {
	countInspectedLines,
	type GradedInspectionFinding,
	toInspectionReportCard,
	toInspectionScore,
	toWrittenInspectionFindings,
} from "./inspectionReportCard"
import { unfinishedInspectionSubjects } from "./inspectionReportCoverage"
import { initializeSubjectUsage } from "./inspectionSubjectUsage"

// an open, inspected, medium N+1 query off the hot path, with the fields a test sets
function toFinding(fields: Partial<GradedInspectionFinding> = {}): GradedInspectionFinding {
	return {
		findingType: "nPlusOneQuery",
		subject: null,
		severity: "medium",
		isOnHotPath: false,
		status: "open",
		isNotInspected: false,
		...fields,
	}
}

// the report card of a performance inspection over 10,000 lines
function toReportCard(findings: GradedInspectionFinding[]): StoredInspectionReportCard {
	return toInspectionReportCard({ inspectionKind: "performance", findings, inspectedLineCount: 10_000, fixedCount: 3 })
}

test("the score is 100 with no points and falls with the density, rounded down to two decimals", () => {
	expect(toInspectionScore(0, 10_000)).toBe(100)
	expect(toInspectionScore(3, 10_000)).toBe(90.48)
	expect(toInspectionScore(30, 10_000)).toBe(36.78)
	expect(toInspectionScore(1, 100_000)).toBe(99.47)
	expect(toInspectionScore(5, 0)).toBe(0)
})

test("a codebase ten times larger earns about six times the room, not ten", () => {
	expect(toInspectionScore(30, 100_000)).toBe(85.34)
	expect(toInspectionScore(30 * 10 ** 0.8, 100_000)).toBe(toInspectionScore(30, 10_000))
})

test("critical, high, medium, and low cost 20, 8, 3, and 1 points, and the hot path costs half again", () => {
	expect(toReportCard([toFinding({ severity: "critical" })]).score).toBe(toInspectionScore(20, 10_000))
	expect(toReportCard([toFinding({ severity: "high" })]).score).toBe(toInspectionScore(8, 10_000))
	expect(toReportCard([toFinding({ severity: "medium" })]).score).toBe(toInspectionScore(3, 10_000))
	expect(toReportCard([toFinding({ severity: "low" })]).score).toBe(toInspectionScore(1, 10_000))
	expect(toReportCard([toFinding({ severity: "critical", isOnHotPath: true })]).score).toBe(
		toInspectionScore(30, 10_000),
	)
})

test("only open and reopened inspected findings count, a reopened one costs half again, and each dismissal shows as dismissed", () => {
	const reportCard = toReportCard([
		toFinding({ severity: "high" }),
		toFinding({ severity: "low", status: "reopened" }),
		toFinding({ severity: "critical", isNotInspected: true }),
		toFinding({ severity: "critical", status: "fixed" }),
		toFinding({ severity: "critical", status: "dismissed" }),
		toFinding({ severity: "critical", status: "dismissed" }),
	])
	expect(reportCard.severityCounts).toEqual({ critical: 0, high: 1, medium: 0, low: 1 })
	expect(reportCard.score).toBe(toInspectionScore(9.5, 10_000))
	expect(reportCard.dismissedCount).toBe(2)
	expect(reportCard.fixedCount).toBe(3)
})

test("each subject of the kind gets a row, and a finding with no subject counts under its finding type's", () => {
	const reportCard = toReportCard([
		toFinding({ severity: "high" }),
		toFinding({ findingType: "synchronousIoOnHotPath", severity: "critical" }),
		toFinding({ subject: "memoryAndAllocation", severity: "low" }),
	])
	const rowsBySubject = new Map(reportCard.subjects.map((row) => [row.subject, row]))
	expect([...rowsBySubject.keys()]).toEqual([
		"databaseQueries",
		"hotPathIo",
		"memoryAndAllocation",
		"frontendRenderingAndBundle",
		"concurrencyAndJobs",
	])
	expect(rowsBySubject.get("databaseQueries")?.severityCounts.high).toBe(1)
	expect(rowsBySubject.get("hotPathIo")?.score).toBe(toInspectionScore(20, 10_000))
	expect(rowsBySubject.get("memoryAndAllocation")?.severityCounts.low).toBe(1)
	expect(rowsBySubject.get("concurrencyAndJobs")?.score).toBe(100)
})

test("the written findings apply each update's fields and add each insert open, with the defaults of an old report", () => {
	const writtenFindings = toWrittenInspectionFindings({
		storedFindings: [{ ...toFinding(), id: "finding-1" }],
		changes: {
			updates: [{ id: "finding-1", fields: { status: "fixed", severity: undefined } }],
			inserts: [
				{ findingType: "unboundedFanOut", severity: "high", isOnHotPath: true, subject: "concurrencyAndJobs" },
				{ findingType: "unboundedQuery" },
			],
		} as unknown as Parameters<typeof toWrittenInspectionFindings>[0]["changes"],
	})
	expect(
		writtenFindings.map(({ status, severity, isOnHotPath, subject }) => ({ status, severity, isOnHotPath, subject })),
	).toEqual([
		{ status: "fixed", severity: "medium", isOnHotPath: false, subject: null },
		{ status: "open", severity: "high", isOnHotPath: true, subject: "concurrencyAndJobs" },
		{ status: "open", severity: "medium", isOnHotPath: false, subject: null },
	])
})

test("the inspected lines are every snapshot file's lines", () => {
	expect(
		countInspectedLines(
			new Map([
				["a.ts", "one\ntwo\nthree"],
				["b.ts", "one"],
			]),
		),
	).toBe(4)
})

test("optional adoptions cost no points and replacements use standard severity", () => {
	const card = toInspectionReportCard({
		inspectionKind: "upgrades",
		findings: [
			toFinding({ findingType: "adoptPackageFeature", severity: "critical" }),
			toFinding({ findingType: "reviewPackageChange", severity: "critical" }),
			toFinding({ findingType: "replacePackage" }),
		],
		fixedCount: 0,
		inspectedLineCount: 10000,
	})
	expect(card.score).toBe(toInspectionScore(3, 10000))
})

test("open and reopened deprecations lower both scores once per verified issue", () => {
	const review = toFinding({ findingType: "reviewPackageChange", severity: "low", subject: "stackHealth" })
	const statuses = ["open", "reopened", "dismissed", "fixed", "open"] as const
	const storedFindings = statuses.map((status, index) => ({
		...review,
		id: String(index),
		fingerprint: String(index),
		status,
		isNotInspected: index === 4,
	}))
	const packageChanges = storedFindings.map((row) => ({
		inspectionFindingFingerprint: row.fingerprint,
		packageChangeKinds: ["Deprecations" as const],
	}))
	const findings = toWrittenInspectionFindings({
		storedFindings,
		changes: { inserts: [], updates: [] },
		packageChanges: [...packageChanges, ...packageChanges],
	})
	const card = toInspectionReportCard({
		inspectionKind: "upgrades",
		findings,
		inspectedLineCount: 10000,
		fixedCount: 0,
	})
	expect(card.score).toBe(toInspectionScore(2.5, 10000))
	expect(card.score).toBe(card.subjects[0]?.score ?? null)
	expect(card.severityCounts.low).toBe(2)
	expect(card.dismissedCount).toBe(1)
})

test("a first inspection grades a new deprecated declaration", () => {
	const findings = toWrittenInspectionFindings({
		storedFindings: [],
		changes: {
			updates: [],
			inserts: [
				{
					...toFinding({ findingType: "reviewPackageChange", severity: "low", subject: "stackHealth" }),
					fingerprint: "deprecated",
				},
			],
		} as unknown as Parameters<typeof toWrittenInspectionFindings>[0]["changes"],
		packageChanges: [{ inspectionFindingFingerprint: "deprecated", packageChangeKinds: ["Deprecations"] }],
	})
	expect(
		toInspectionReportCard({ inspectionKind: "upgrades", findings, inspectedLineCount: 584255, fixedCount: 0 }).score,
	).toBeLessThan(100)
})

test("Security grades its six subjects with the same points and multipliers, and a clean subject scores 100", () => {
	// an exposed critical injection, a reopened high access control issue, a high configuration issue, and a fixed secret
	const reportCard = toInspectionReportCard({
		inspectionKind: "security",
		findings: [
			toFinding({ findingType: "queryInjection", severity: "critical", isOnHotPath: true }),
			toFinding({
				findingType: "missingAuthorization",
				subject: "accessControl",
				severity: "high",
				status: "reopened",
			}),
			toFinding({ findingType: "permissiveCors", severity: "high" }),
			toFinding({ findingType: "hardcodedSecret", severity: "critical", status: "fixed" }),
		],
		inspectedLineCount: 10_000,
		fixedCount: 1,
	})

	// the overall row: 20 times 1.5 on the hot path, 8 times 1.5 once reopened, and 8
	expect(reportCard.score).toBe(toInspectionScore(50, 10_000))
	expect(reportCard.severityCounts).toEqual({ critical: 1, high: 2, medium: 0, low: 0 })

	// the six rows in order, each from its own issues, with no open secret leaving Secrets in code at 100
	expect(reportCard.subjects.map(({ subject, score }) => [subject, score])).toEqual([
		["injection", toInspectionScore(30, 10_000)],
		["accessControl", toInspectionScore(12, 10_000)],
		["secrets", 100],
		["inputHandling", 100],
		["cryptography", 100],
		["configuration", toInspectionScore(8, 10_000)],
	])
})

test("both new subjects affect the percent and ungraded rows keep their reason across a read", () => {
	// Use the full snapshot candidates even after an incremental read.
	const findings = [
		toFinding({ findingType: "unboundedModelSpend", isOnHotPath: true }),
		toFinding({ findingType: "sharedWorkerPool", severity: "high" }),
	]
	const options = {
		inspectionKind: "performance" as const,
		findings,
		inspectedLineCount: 10000,
		fixedCount: 0,
		subjectsWithInspectionFindingCandidates: new Set(["aiCalls", "capacityAndDeploys"] as const),
	}
	const graded = toInspectionReportCard(options)
	expect(graded.subjects.slice(-2).map((row) => row.score)).toEqual([86.07, 76.59])
	expect(graded.score).toBe(65.92)
	expect(
		toInspectionReportCard({
			...options,
			findings: [
				toFinding({ findingType: "unboundedModelSpend", isOnHotPath: true }),
				toFinding({ findingType: "sharedWorkerPool", status: "dismissed" }),
			],
		}).score,
	).toBe(86.07)
	expect(toInspectionReportCard({ ...options, findings: [] }).subjects.at(-2)?.score).toBe(100)

	// A partial session keeps all findings but grades only finished areas. Legacy cards keep five rows.
	const partial = toInspectionReportCard({ ...options, unfinishedSubjects: ["aiCalls"] })
	expect(partial.score).toBe(76.59)
	expect(partial.coverageLabel).toBe("Partial: 6 of 7 areas")
	expect(partial.severityCounts).toEqual(graded.severityCounts)
	expect(partial.ungradedSubjects).toEqual([{ subject: "aiCalls", reason: "incomplete" }])
	// check a report without findings
	const empty = toReportCard([])
	expect(empty.ungradedSubjects?.map((row) => row.reason)).toEqual(["noEvidence", "noEvidence"])
	// validate legacy and current cards
	const legacy = { ...empty, ungradedSubjects: undefined }
	for (const card of [legacy, partial, graded, empty]) {
		const reportCard = { ...card, scoreChange: null, openCount: 0, inspectedLineCount: 10000, gradedAt: "2026-12-14" }
		expect(inspectionReportCardResponse.parse({ reportCard, canFixAll: false }).reportCard).toEqual(reportCard)
	}
})

test("withhold grades for skipped legacy areas and never-started areas during a pause", () => {
	const pass = toFreshInspectionFindingPass(10)
	const subjects = [...INSPECTION_KINDS.performance.subjects]
	pass.ending = { status: "stoppedAtBudget", riskPlaces: [] }
	expect(unfinishedInspectionSubjects("performance", pass)).toEqual(subjects)
	pass.ending = { status: "finished", riskPlaces: [] }
	expect(unfinishedInspectionSubjects("performance", pass)).toEqual([])
	// Complete one area before the other sessions have started.
	pass.ending = null
	initializeSubjectUsage(pass, new Map([["source.ts", "code"]]), new Map([["databaseQueries", ["source.ts"]]]))
	const area = pass.usage.bySubject?.databaseQueries
	if (!area) {
		throw new Error("Missing area")
	}
	area.coverage = "read"
	expect(unfinishedInspectionSubjects("performance", pass)).toEqual(
		subjects.filter((subject) => subject !== "databaseQueries"),
	)
})

test("compare identical coverage across older cards that omitted empty ungraded areas", () => {
	const card = toReportCard([])
	expect(
		haveMatchingInspectionCoverage({ ...card, ungradedSubjects: undefined }, { ...card, ungradedSubjects: [] }),
	).toBeTrue()
})

test("zero fallback counts never credit a model", () => {
	expect(inspectionModelNote({ fallbackOpus: 0, fallbackFable: 0, "fallbackModel_gpt-5": 0 })).toBeUndefined()
	expect(inspectionModelNote({ fallbackOpus: 1 })).toContain("Claude Opus")
})
