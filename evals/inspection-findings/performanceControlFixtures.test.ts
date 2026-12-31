// the Performance control fixture tests. each label verifies at its exact operation
// a missing, misplaced or repeated finding fails the score. a scripted pass keeps only independently confirmed reports
import { expect, spyOn, test } from "bun:test"
import { join } from "node:path"
import { FINDING_TYPE_SUBJECTS } from "@carlnotes/contracts/inspections"
import * as proxy from "@carlnotes/models/litellmProxy"
import {
	ARCHITECTURE_TEXT,
	restoreInspectionFindingModel,
} from "@carlnotes/pipeline/inspections/findInspectionFindingsTestFixtures"
import type { InspectionFileNote } from "@carlnotes/pipeline/inspections/inspectionFileNotes"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import { verifyInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { refuseRequests, toTestInspectionFinding } from "./inspectionEvalTestFixtures"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import {
	FIXTURE_REPOSITORIES_PATH,
	type InspectionFixtureLabels,
	loadInspectionFixture,
	PERFORMANCE_CONTROL_FIXTURE_NAMES,
	runFixtureInspectionFindingPass,
} from "./inspectionFixtures"

test("each Performance control label verifies at its exact operation and a miss, duplicate or guarded flag fails", async () => {
	refuseRequests()
	for (const fixtureName of PERFORMANCE_CONTROL_FIXTURE_NAMES) {
		// read each fixture with the fixture reader and verifier
		const { labels, snapshotFiles } = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
		expect(snapshotFiles.has("excluded/demo.js")).toBe(false)
		expect(snapshotFiles.has("excluded/preview.js")).toBe(false)
		expect(labels.plantedFindings).toHaveLength(fixtureName === "model-calls" ? 6 : 3)
		const reports = labels.plantedFindings.map((label) => {
			const verifyInspectionFindingResult = verifyInspectionFinding({
				inspectionKind: "performance",
				snapshotFiles,
				report: {
					...label,
					startLine: 1,
					endLine: label.focusLine,
					controlCheckExplanation: "Checked call sites and options",
					mechanism: "Verified operation",
					fix: "Enforce a bound",
					impact: "medium",
					severity: "medium",
					isOnHotPath: false,
				},
			})
			// require a verified finding
			if (verifyInspectionFindingResult.status !== "verified") {
				throw new Error(verifyInspectionFindingResult.reason)
			}
			// check the verification result
			expect(verifyInspectionFindingResult.inspectionFinding.fingerprint).toBe(label.fingerprint)
			expect(verifyInspectionFindingResult.inspectionFinding.subject).toBe(FINDING_TYPE_SUBJECTS[label.findingType])
			return verifyInspectionFindingResult.inspectionFinding
		})
		// score the complete report set
		const score = scoreInspectionFindings(labels, reports)
		expect(score.missedSymbols).toEqual([])
		expect(score.fixEffortMisses).toEqual([])
		expect(score.passedUnitCount).toBe(score.unitCount)
		// check missing, misplaced and duplicate inspection findings
		for (const report of reports) {
			const otherReports = reports.filter((otherReport) => otherReport !== report)
			expect(scoreInspectionFindings(labels, otherReports).missedSymbols).toHaveLength(1)
			expect(
				scoreInspectionFindings(labels, [...otherReports, { ...report, focusLine: 1000 }]).missedSymbols,
			).toHaveLength(1)
			expect(scoreInspectionFindings(labels, [...reports, report]).unlabelledFindings).toHaveLength(1)
		}
		// verify the labeled clean examples
		for (const cleanSymbol of labels.cleanSymbols) {
			expect(snapshotFiles.get(cleanSymbol.filePath)).toContain(cleanSymbol.symbolName)
			expect(
				scoreInspectionFindings(labels, [
					...reports,
					toTestInspectionFinding(cleanSymbol.filePath, cleanSymbol.symbolName),
				]).flaggedCleanSymbols,
			).toHaveLength(1)
		}
	}
})

type FileRequest = {
	followUp?: { path: string; source: [number, string][] }[]
	anchor: { path: string }
	leads: { id: number; line: number; findingType: string }[]
}
function fileRequest(request: Record<string, unknown>): FileRequest | undefined {
	const content = (request.messages as { content?: unknown }[])?.[0]?.content
	if (typeof content !== "string") {
		return
	}
	// Separate a file judgment from the architecture and guidance requests.
	const line = content.split("\n").find((item) => item.startsWith('{"leads":'))
	return line ? JSON.parse(line) : undefined
}

function confirmedReport(row: InspectionFixtureLabels["plantedFindings"][number]) {
	const { filePath, symbolName, findingType, focusLine, fixEffort, subject } = row
	return {
		filePath,
		symbolName,
		findingType,
		focusLine,
		fixEffort,
		subject,
		startLine: focusLine,
		endLine: focusLine,
		controlCheckExplanation: "Checked the caller, guard and proxy.",
		mechanism: "Missing control.",
		fix: "Apply the bound.",
		impact: "medium",
		severity: "medium",
		isOnHotPath: false,
	}
}

// Leave exactly one planted issue open for one request for exact lines.
function scriptedJudgment(labels: InspectionFixtureLabels) {
	const initial = new Set<string>()
	let deferred: InspectionFixtureLabels["plantedFindings"][number] | undefined
	let followUps = 0
	// Resolve labels by file, position and type, including the requested line.
	function answer({ anchor, leads, followUp }: FileRequest) {
		const path = anchor.path
		const match = (item: FileRequest["leads"][number]) =>
			labels.plantedFindings.find(
				(label) => label.filePath === path && label.focusLine === item.line && label.findingType === item.findingType,
			)
		// Count the escalation and require a single outstanding lead.
		if (followUp) {
			followUps++
			expect(leads).toHaveLength(1)
			// Check that this is the issue left out of the initial reply.
			const first = leads[0]
			if (!first || !deferred || match(first) !== deferred) {
				throw Error("Unexpected follow-up")
			}
			// Confirm the second judgment receives only the requested range.
			expect(followUp).toEqual([{ path, source: [[first.line, expect.any(String)]] }])
			return toStubTextTurn(JSON.stringify([{ id: first.id, report: confirmedReport(deferred) }]))
		}
		// Clear every unplanted scanner site with visible code and report every other plant together.
		expect(initial.has(path)).toBe(false)
		initial.add(path)
		const rows = []
		for (const item of leads) {
			const row = match(item)
			// Ask for one exact line on one planted issue.
			if (row && !deferred) {
				deferred = row
				rows.push({ id: item.id, read: [{ path, startLine: item.line, endLine: item.line }] })
				continue
			}
			// Return a decision for every remaining id in this file.
			const { id, line } = item
			rows.push(row ? { id, report: confirmedReport(row) } : { id, reason: "Already bounded", lines: [{ path, line }] })
		}
		return toStubTextTurn(JSON.stringify(rows))
	}
	return { answer, followUpCount: () => followUps }
}

test("a scripted pass covers both control fixtures and keeps only independently confirmed reports", async () => {
	// service calls are refused. scripted replies exercise the finder, verifier and guidance boundaries only
	refuseRequests()
	try {
		for (const fixtureName of PERFORMANCE_CONTROL_FIXTURE_NAMES) {
			const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
			const { labels, snapshotFiles } = fixture
			// Bind a controlled discovery result and exercise the real grouping, report and confirmation path.
			spyOn(proxy, "configuredModelId").mockReturnValue("claude-opus-5-6")
			const frozen = new Map<string, InspectionFileNote>()
			for (const path of snapshotFiles.keys()) {
				const leads = labels.plantedFindings
					.filter((row) => row.filePath === path)
					.map((row) => ({
						kind: "performance" as const,
						subject: FINDING_TYPE_SUBJECTS[row.findingType],
						findingType: row.findingType,
						line: row.focusLine ?? 0,
						symbol: row.symbolName,
						reason: "The operation has no bound",
						strength: "strong" as const,
					}))
				frozen.set(path, { facts: [], leads })
			}
			// Match each request by its actual grouped locations, including independent static leads.
			let confirmationCount = 0
			const judgment = scriptedJudgment(labels)
			stubInspectModel(async (request) => {
				const file = fileRequest(request)
				if (file) {
					expect(request.tools).toBeUndefined()
					return judgment.answer(file)
				}
				// Identify the guidance role by its output schema, independent of prompt wording.
				if (JSON.stringify(request.output_config)?.includes('"guidance"')) {
					confirmationCount++
					return toStubTextTurn('{"confirmed":true,"guidance":"Set the bound and test both sides."}')
				}
				return toStubTextTurn(ARCHITECTURE_TEXT)
			})
			// run the fixture and check completion
			const escalations = new Set<string>()
			const pass = await runFixtureInspectionFindingPass(
				fixture,
				undefined,
				frozen,
				undefined,
				({ openFileJudgments = {} }) => {
					for (const { activeAnalysis } of Object.values(openFileJudgments)) {
						if (activeAnalysis && activeAnalysis.cursor >= 0) {
							escalations.add([activeAnalysis.identity, activeAnalysis.cursor].join("/"))
						}
					}
				},
			)
			// compare the measured transition with the actual number of follow-ups
			expect(escalations.size).toBe(1)
			expect(judgment.followUpCount()).toBe(1)
			expect(pass.passEnding).toBe("finished")
			expect(pass.unfinishedSubjects).toHaveLength(0)
			expect(confirmationCount).toBe(labels.plantedFindings.length)
			// inspect the resulting findings
			expect(
				pass.inspectionFindings.every(
					(inspectionFinding) => inspectionFinding.evidenceDigest && inspectionFinding.fixGuidance,
				),
			).toBe(true)
			expect(scoreInspectionFindings(labels, pass.inspectionFindings).missedSymbols).toEqual([])
			// check coverage for each label
			for (const label of labels.plantedFindings) {
				expect(pass.coveredPathsBySubject.get(label.subject ?? "")?.has(label.filePath)).toBe(true)
			}
		}
	} finally {
		// restore the model mocks and the database connection pool
		restoreInspectionFindingModel()
	}
})
