import { describe, expect, test } from "bun:test"
import { MODULE_SYMBOL_NAME } from "@carlnotes/contracts/inspectionFindings"
import type { InspectionDecision } from "./inspectionDecisions"
import { toReportTool } from "./inspectionFindingAnswers"
import { readTestSource, toTestSnapshotEvidence } from "./sourceReadTestFixtures"
import { type VerifiedInspectionFinding, verifyInspectionFinding } from "./verifyInspectionFinding"
import { REPORT, verifyPerformanceReport } from "./verifyInspectionFindingTestFixtures"

test("cite the unique model dispatch and retain the enclosing control as supporting evidence", () => {
	const filePath = "work.ts"
	const snapshotFiles = new Map([
		[
			filePath,
			[
				"async function run(items) {",
				"  for (const item of items) {",
				"    await provider.responses.create({input: item})",
				"  }",
				"  await save()",
				"  await provider.responses.create({input: 'summary'})",
				"}",
			].join("\n"),
		],
	])
	// Use the real syntax map and the reader's modelCall sites.
	const source = readTestSource(snapshotFiles)
	const report = {
		...REPORT,
		filePath,
		symbolName: "run",
		startLine: 1,
		endLine: 5,
		focusLine: 5,
		findingType: "longModelWorkWithoutCheckpoint",
		subject: "aiCalls",
		controlCheckExplanation: "Progress is saved only after all requests finish",
	}
	const verifyCall = (endLine: number, files = snapshotFiles): ReturnType<typeof verifyInspectionFinding> =>
		verifyInspectionFinding({
			inspectionKind: "performance",
			report: { ...report, endLine },
			snapshotFiles: files,
			mapFilesByPath: new Map(source.map.files.map((file) => [file.path, file])),
			sourceCandidates: source.candidates,
		})
	// Keep the actual request first without changing the submitted range.
	expect(verifyCall(5)).toMatchObject({
		status: "verified",
		inspectionFinding: {
			focusLine: 3,
			startLine: 1,
			endLine: 5,
			qualityEvidence: {
				sites: [
					{ path: filePath, line: 3 },
					{ path: filePath, line: 5 },
				],
			},
		},
	})
	// Never choose between two calls or expose the line of a hidden one.
	expect(verifyCall(7)).toMatchObject({ status: "verified", inspectionFinding: { focusLine: 5 } })
	const excerpt = new Map([[filePath, (snapshotFiles.get(filePath) ?? "").replace(/ {4}await provider.*/, "")]])
	expect(verifyCall(5, excerpt)).toMatchObject({ status: "verified", inspectionFinding: { focusLine: 5 } })
})

describe("a trailing range beyond the pinned file", () => {
	// keep the real symbol and its call inside the proposed range
	const source = "function listOrders() {\r\n  return db.query()\r\n}\r\n"
	const snapshotFiles = new Map([[REPORT.filePath, source]])
	const report = { ...REPORT, symbolName: "listOrders", startLine: 1, focusLine: 2, endLine: 4 }
	test("save a correction with its location without changing the submitted report", () => {
		// run the actual reporting tool and collect its private decisions
		const accepted: VerifiedInspectionFinding[] = []
		const decisions: InspectionDecision[] = []
		const tool = toReportTool({
			inspectionKind: "performance",
			snapshotFiles,
			addInspectionFinding: (finding) => accepted.push(finding),
			onDecision: (decision) => decisions.push(decision),
		})
		expect(tool.run(report).isError).toBe(false)
		expect(accepted).toMatchObject([{ startLine: 1, focusLine: 2, endLine: 3 }])
		expect(report.endLine).toBe(4)
		// preserve the submitted and stored ends in the private result alone
		expect(decisions).toMatchObject([
			{
				stage: "verification",
				outcome: "clamped",
				filePath: report.filePath,
				line: 2,
				reason: expect.stringContaining("1 to 4 at the last source line 3"),
			},
		])
	})
	test("check supporting ranges with the same evidence rule", () => {
		const primary = { ...report, endLine: 3 }
		const site = { ...report, filePath: "other.ts" }
		const files = new Map([...snapshotFiles, [site.filePath, source] as const])
		expect(verifyPerformanceReport({ ...primary, supportingSites: [site] }, files)).toMatchObject({
			status: "verified",
			corrections: [{ filePath: site.filePath, outcome: "clamped" }],
		})
		expect(verifyPerformanceReport({ ...primary, supportingSites: [{ ...site, focusLine: 4 }] }, files).status).toBe(
			"refused",
		)
	})
	test("reject invalid focus, width, order, blank evidence and absent names even after clipping", () => {
		for (const fields of [
			{ startLine: 0 },
			{ startLine: 4, focusLine: 4 },
			{ startLine: 3, endLine: 2 },
			{ focusLine: 4 },
			{ startLine: 2, focusLine: 1 },
			{ endLine: 201 },
			{ symbolName: "unrelated" },
		]) {
			expect(verifyPerformanceReport({ ...report, ...fields }, snapshotFiles).status).toBe("refused")
		}
		// reject an empty cited line even with a valid module name
		const blank = new Map([[report.filePath, "function listOrders() {\n\n}\n"]])
		expect(verifyPerformanceReport({ ...report, symbolName: MODULE_SYMBOL_NAME }, blank).status).toBe("refused")
	})
	test("require cited text at the module focus when no named symbol is available", () => {
		const moduleReport = { ...report, symbolName: MODULE_SYMBOL_NAME, mechanism: "Calls db.query for every order." }
		expect(verifyPerformanceReport(moduleReport, snapshotFiles).status).toBe("verified")
		expect(
			verifyPerformanceReport({ ...moduleReport, mechanism: "Calls fetchOrders for every order." }, snapshotFiles)
				.status,
		).toBe("refused")
	})
	test("reject a span that still crosses a mapped symbol boundary", () => {
		const files = new Map([[report.filePath, `${source}export const after = 1\n`]])
		const { mapFilesByPath } = toTestSnapshotEvidence(files)
		const result = verifyInspectionFinding({
			inspectionKind: "performance",
			report: { ...report, endLine: 5 },
			snapshotFiles: files,
			mapFilesByPath,
		})
		expect(result).toMatchObject({ status: "refused", reason: expect.stringContaining("not inside listOrders") })
	})
})
