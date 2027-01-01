// the report card's score: penalty points by severity, the hot path's and a reopening's multipliers, the falling weight of
// repeated issues, the density over the square root of the lines, which findings count, the dismissed ones, each subject's
// row, and the findings as the comparison writes them
import { describe, expect, test } from "bun:test"
import { inspectionFindingSeverities } from "@carlnotes/contracts/inspectionFindings"
import {
	haveComparableInspectionScores,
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

// the report card of a performance inspection, over 10,000 lines unless a test names another size
function toReportCard(findings: GradedInspectionFinding[], inspectedLineCount = 10_000): StoredInspectionReportCard {
	return toInspectionReportCard({ inspectionKind: "performance", findings, inspectedLineCount, fixedCount: 3 })
}

test("the score is 100 with no points and falls with the density, rounded down to two decimals", () => {
	expect(toInspectionScore(0, 10_000)).toBe(100)
	expect(toInspectionScore(3, 10_000)).toBe(97.04)
	expect(toInspectionScore(30, 10_000)).toBe(74.08)
	expect(toInspectionScore(1, 100_000)).toBe(99.68)
	expect(toInspectionScore(5, 0)).toBe(0.67)
})

describe("the rules of the score", () => {
	// a repeatable list of numbers from 0 up to 1, so that a failure repeats
	let randomSeed = 1
	const toRandomNumber = (): number => {
		randomSeed = (randomSeed * 48_271) % 2_147_483_647
		return randomSeed / 2_147_483_647
	}
	const pickOne = <Choice>(choices: readonly Choice[]): Choice =>
		choices[Math.floor(toRandomNumber() * choices.length)] as Choice

	// up to 25 open issues of four types in three subjects, with every severity, on and off the hot path
	const toRandomFindings = (): GradedInspectionFinding[] =>
		Array.from({ length: 1 + Math.floor(toRandomNumber() * 25) }, () =>
			toFinding({
				findingType: pickOne(["nPlusOneQuery", "unboundedQuery", "synchronousIoOnHotPath", "unboundedFanOut"]),
				severity: pickOne(inspectionFindingSeverities),
				isOnHotPath: pickOne([true, false]),
				status: pickOne(["open", "open", "reopened"]),
			}),
		)

	test("each further issue of one type in one subject adds less, and four equal ones cost as much as two", () => {
		const toRepeatedScore = (count: number): number => toReportCard(Array(count).fill(toFinding())).score ?? 0
		expect([1, 2, 3, 4].map(toRepeatedScore)).toEqual([97.04, 95.84, 94.93, toInspectionScore(3 * 2, 10_000)])

		// issues of two types, or of one type in two subjects, each count in full
		const fullScore = toInspectionScore(3 + 3, 10_000)
		expect(toReportCard([toFinding(), toFinding({ findingType: "unboundedQuery" })]).score).toBe(fullScore)
		expect(toReportCard([toFinding(), toFinding({ subject: "memoryAndAllocation" })]).score).toBe(fullScore)
	})

	test("a codebase with ten times the lines and ten times the issues keeps its score", () => {
		for (let i = 0; i < 20; i++) {
			const findings = toRandomFindings()
			const tenfoldFindings = Array.from({ length: 10 }, () => findings).flat()
			expect(toReportCard(tenfoldFindings, 300_000).score).toBeCloseTo(toReportCard(findings, 30_000).score ?? 0, 1)
		}
		// the same single issue costs less in a larger codebase, but a tenth of the cost would need a hundred times the lines
		expect(toReportCard([toFinding({ severity: "critical", isOnHotPath: true })], 100_000).score).toBe(90.94)
		expect(toInspectionScore(30, 1_000_000)).toBe(toInspectionScore(3, 10_000))
	})

	test("fixing any issue never lowers a score", () => {
		for (let i = 0; i < 100; i++) {
			const findings = toRandomFindings()
			const inspectedLineCount = 1_000 + Math.floor(toRandomNumber() * 1_000_000)
			const reportCard = toReportCard(findings, inspectedLineCount)
			// fix each issue in turn
			for (const fixedFinding of findings) {
				const openFindings = findings.filter((finding) => finding !== fixedFinding)
				const nextReportCard = toReportCard(openFindings, inspectedLineCount)
				// compare the overall score and each subject's
				expect(nextReportCard.score).toBeGreaterThanOrEqual(reportCard.score ?? 100)
				for (const [row, subjectGrade] of nextReportCard.subjects.entries()) {
					expect(subjectGrade.score).toBeGreaterThanOrEqual(reportCard.subjects[row]?.score ?? 100)
				}
			}
		}
	})

	test("a critical issue always costs visibly, also among many others in a large codebase", () => {
		// each codebase's lines, and how many high issues of the same type it has on the hot path already
		for (const [inspectedLineCount, highCount] of [
			[10_000, 0],
			[10_000, 10],
			[100_000, 60],
			[1_000_000, 300],
		] as const) {
			const highFindings = Array(highCount).fill(toFinding({ severity: "high", isOnHotPath: true }))
			const score = toReportCard(highFindings, inspectedLineCount).score ?? 0
			const criticalFinding = toFinding({ severity: "critical" })
			expect(toReportCard([...highFindings, criticalFinding], inspectedLineCount).score).toBeLessThan(score - 0.5)
		}

		// the twentieth critical issue of one type in a million lines still changes the percent
		const toCriticalScore = (count: number): number =>
			toReportCard(Array(count).fill(toFinding({ severity: "critical" })), 1_000_000).score ?? 0
		expect(toCriticalScore(20)).toBeLessThan(toCriticalScore(19) - 0.1)
	})

	test("only no issue scores 100", () => {
		expect(toReportCard([], 10_000_000).score).toBe(100)
		expect(toReportCard([toFinding({ severity: "low" })], 10_000_000).score).toBeLessThan(100)
	})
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
		toFinding({ findingType: "unboundedQuery", severity: "low", status: "reopened" }),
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
				{
					id: "finding-2",
					findingType: "unboundedFanOut",
					severity: "high",
					isOnHotPath: true,
					subject: "concurrencyAndJobs",
				},
				{ id: "finding-3", findingType: "unboundedQuery" },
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
	// the reopened one costs 1.5 points in full, and the open one a second issue's share of 1
	expect(card.score).toBe(toInspectionScore(1.5 + (Math.SQRT2 - 1), 10000))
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
	expect(graded.subjects.slice(-2).map((row) => row.score)).toEqual([95.59, 92.31])
	expect(graded.score).toBe(88.24)
	expect(
		toInspectionReportCard({
			...options,
			findings: [
				toFinding({ findingType: "unboundedModelSpend", isOnHotPath: true }),
				toFinding({ findingType: "sharedWorkerPool", status: "dismissed" }),
			],
		}).score,
	).toBe(95.59)
	expect(toInspectionReportCard({ ...options, findings: [] }).subjects.at(-2)?.score).toBe(100)

	// A partial session keeps all findings but grades only finished areas. Legacy cards keep five rows.
	const partial = toInspectionReportCard({ ...options, unfinishedSubjects: ["aiCalls"] })
	expect(partial.score).toBe(92.31)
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
		haveComparableInspectionScores({ ...card, ungradedSubjects: undefined }, { ...card, ungradedSubjects: [] }),
	).toBeTrue()
})

test("two scores compare only if one formula produced both", () => {
	const card = toReportCard([])
	const firstFormulaCard = { ...card, scoreFormulaVersion: undefined }
	expect(haveComparableInspectionScores(card, firstFormulaCard)).toBeFalse()
	expect(haveComparableInspectionScores(firstFormulaCard, { ...firstFormulaCard })).toBeTrue()
})

test("zero fallback counts never credit a model", () => {
	expect(inspectionModelNote({ fallbackOpus: 0, fallbackFable: 0, "fallbackModel_gpt-5": 0 })).toBeUndefined()
	expect(inspectionModelNote({ fallbackOpus: 1 })).toContain("Claude Opus")
})
