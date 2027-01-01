// the command that gives a published report the score of the current formula, on a real database
import { expect } from "bun:test"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { loadInspectionRow } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { toOrderFiles } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { eq } from "drizzle-orm"
import { testOnDatabase } from "../apps/worker/parallelFileReadTestFixtures"
import { inspectFirstCommit, storeEarlierFinding } from "../apps/worker/wholeInspectionTestFixtures"

setUpInspectionRecoveryTests()

testOnDatabase("an old score is replaced only if the report still has the Topic's findings", async (options) => {
	// publish a report, and store it as the first formula scored it
	const storedFinding = await storeEarlierFinding(options, { filePath: "src/orders1.ts" })
	const { id: inspectionId, reportCard } = await inspectFirstCommit(options, toOrderFiles(11))
	const oldReportCard = toOldReportCard(reportCard)
	await storeReportCard(inspectionId, oldReportCard)
	const { updatedAt } = await loadInspectionRow(inspectionId)

	// expect a preview to print both scores and save none
	const scores = { inspectionId, oldScore: 5.57, newScore: reportCard?.score }
	expect(rescoreReports(inspectionId)).toMatchObject(scores)
	expect(await loadInspectionRow(inspectionId)).toMatchObject({ reportCard: oldReportCard, updatedAt })

	// expect the report as the current formula wrote it, and nothing left to do after that
	expect(rescoreReports(inspectionId, "--apply")).toMatchObject(scores)
	expect(await loadInspectionRow(inspectionId)).toMatchObject({ reportCard, updatedAt })
	expect(rescoreReports(inspectionId, "--apply")).toBeUndefined()

	// expect the old score to stay once a person has dismissed a finding of the report
	await storeReportCard(inspectionId, oldReportCard)
	await db.update(inspectionFindings).set({ status: "dismissed" }).where(eq(inspectionFindings.id, storedFinding.id))
	expect(rescoreReports(inspectionId, "--apply")).toMatchObject({ inspectionId, oldScore: 5.57, newScore: null })
	expect((await loadInspectionRow(inspectionId)).reportCard).toEqual(oldReportCard)
})

// a report card from before the formula had a version
function toOldReportCard(reportCard: StoredInspectionReportCard | null): StoredInspectionReportCard {
	if (!reportCard) {
		throw new Error("Missing report card")
	}
	const { scoreFormulaVersion: _scoreFormulaVersion, ...oldReportCard } = reportCard
	return { ...oldReportCard, score: 5.57, subjects: reportCard.subjects.map((row) => ({ ...row, score: 8.04 })) }
}

async function storeReportCard(inspectionId: string, reportCard: StoredInspectionReportCard): Promise<void> {
	await db
		.update(inspections)
		.set({ reportCard, updatedAt: new Date("2026-12-31T00:00:00Z") })
		.where(eq(inspections.id, inspectionId))
}

// run the command with the settings of the test, and return what it prints for the Inspection
function rescoreReports(inspectionId: string, ...flags: string[]): unknown {
	const command = ["bun", "scripts/rescore-inspection-reports.ts", ...flags]
	const { stdout, stderr, exitCode } = Bun.spawnSync(command, { env: { ...Bun.env } })
	expect(exitCode, stderr.toString()).toBe(0)

	// each line is one report
	const printedReports = stdout.toString().trim().split("\n").filter(Boolean)
	return printedReports
		.map((printedReport) => JSON.parse(printedReport))
		.find((row) => row.inspectionId === inspectionId)
}
