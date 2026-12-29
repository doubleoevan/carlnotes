// the Performance control fixture tests. each label verifies at its exact operation
// a missing, misplaced or repeated finding fails the score. a scripted pass keeps only independently confirmed reports
import { expect, test } from "bun:test"
import { join } from "node:path"
import { FINDING_TYPE_SUBJECTS, INSPECTION_KINDS } from "@carlnotes/contracts/inspections"
import {
	ARCHITECTURE_TEXT,
	restoreInspectionFindingModel,
	toReadFileTurn,
	toToolTurn,
} from "@carlnotes/pipeline/inspections/findInspectionFindingsTestFixtures"
import { stubInspectModel, toStubTextTurn } from "@carlnotes/pipeline/inspections/inspectionModelTestStub"
import {
	toInspectionScopePaths,
	toInspectionSessionSubjectNames,
} from "@carlnotes/pipeline/inspections/inspectionSubjectContinuation"
import { readTestMap, runTestPerformanceChecks } from "@carlnotes/pipeline/inspections/sourceReadTestFixtures"
import { verifyInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { refuseRequests, toTestInspectionFinding } from "./inspectionEvalTestFixtures"
import { scoreInspectionFindings } from "./inspectionFixtureScores"
import {
	FIXTURE_REPOSITORIES_PATH,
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

test("a scripted pass covers both control fixtures and keeps only independently confirmed reports", async () => {
	// service calls are refused. scripted replies exercise the finder, verifier and guidance boundaries only
	refuseRequests()
	try {
		for (const fixtureName of PERFORMANCE_CONTROL_FIXTURE_NAMES) {
			const fixture = await loadInspectionFixture(join(FIXTURE_REPOSITORIES_PATH, fixtureName))
			const { labels, snapshotFiles } = fixture
			const repositoryMap = readTestMap(snapshotFiles)
			const candidatesBySubject = runTestPerformanceChecks(snapshotFiles)
			// script the tool calls for applicable subjects only
			const inspectionFindingTurnsBySubject = new Map<string, ReturnType<typeof toStubTextTurn>[]>()
			for (const inspectionSubject of INSPECTION_KINDS.performance.subjects) {
				const scopePaths = toInspectionScopePaths({
					snapshotFiles,
					repositoryMap,
					inspectionSubject,
					candidates: candidatesBySubject.get(inspectionSubject),
				})
				if (!scopePaths.length) {
					continue
				}
				inspectionFindingTurnsBySubject.set(toInspectionSessionSubjectNames([inspectionSubject]), [
					...scopePaths.map((filePath) => toReadFileTurn(filePath)),
					...labels.plantedFindings
						.filter((plantedLabel) => plantedLabel.subject === inspectionSubject)
						.map(({ filePath, symbolName, findingType, focusLine, fixEffort }) =>
							toToolTurn("reportInspectionFinding", {
								filePath,
								symbolName,
								findingType,
								focusLine,
								fixEffort,
								subject: inspectionSubject,
								startLine: focusLine,
								endLine: focusLine,
								controlCheckExplanation: "Checked the caller, guard and proxy.",
								mechanism: "Missing control.",
								fix: "Apply the bound.",
								impact: "medium",
								severity: "medium",
								isOnHotPath: false,
							}),
						),
					toStubTextTurn('{"riskPlaces":[]}'),
				])
			}
			// serve the scripted tool turns
			let confirmationCount = 0
			stubInspectModel(async (request) => {
				if (request.tools) {
					// Route each concurrent turn to the script for its assigned area.
					const subject = /Inspect only (.*?) in this session/.exec(JSON.stringify(request.messages))?.[1]
					return inspectionFindingTurnsBySubject.get(subject ?? "")?.shift()
				}
				// Identify the guidance role by its output schema, independent of prompt wording.
				if (JSON.stringify(request.output_config)?.includes('"guidance"')) {
					confirmationCount++
					return toStubTextTurn('{"confirmed":true,"guidance":"Set the bound and test both sides."}')
				}
				return toStubTextTurn(ARCHITECTURE_TEXT)
			})
			// run the fixture and check completion
			const pass = await runFixtureInspectionFindingPass(fixture)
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
