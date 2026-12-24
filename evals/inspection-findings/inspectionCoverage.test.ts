import { expect, test } from "bun:test"
import {
	type InspectionCheckpoint,
	toFreshInspectionFindingPass,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { toStoredInspectionFinding } from "@carlnotes/pipeline/inspections/inspectionRecheckTestFixtures"
import { PRIVATE_REPOSITORY } from "@carlnotes/pipeline/inspections/packageRepositoryTestFixtures"
import { EMPTY_ARCHITECTURE } from "@carlnotes/pipeline/inspections/readInspectionArchitecture"
import { hasUnverifiedEarlierFindings } from "@carlnotes/pipeline/inspections/recheckInspectionFindings"
import { toTestCheckpointStore } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import { toPartialInspectionFields } from "@carlnotes/pipeline/inspections/writeInspectionComparison"
import { fixtureReadOutcome } from "./inspectionFixtures"

function completedRead(): InspectionCheckpoint {
	const pass = toFreshInspectionFindingPass(10)
	pass.ending = { status: "finished", riskPlaces: [] }
	return { pass, architecture: { read: EMPTY_ARCHITECTURE, dollars: 0, sharedLimitDollars: 10 }, rechecks: null }
}

test("retain the recheck reason when every subject finished", async () => {
	const checkpoint = completedRead()
	expect(fixtureReadOutcome(checkpoint, false)).toEqual({ passEnding: "finished", reportGaps: [] })
	// Reproduce an uncertain earlier judgment. The recheck omits it from the result map.
	const checkpointStore = await toTestCheckpointStore({ pass: checkpoint.pass })
	const missing = hasUnverifiedEarlierFindings(
		{
			inspectionKind: "performance",
			snapshotFiles: new Map(),
			repository: PRIVATE_REPOSITORY,
			treeEntries: [],
			checkpointStore,
			reservedCents: 53000,
			storedFindings: [toStoredInspectionFinding("pool", { findingType: "sharedWorkerPool" })],
		},
		checkpoint,
	)
	expect(fixtureReadOutcome(checkpoint, missing)).toEqual({
		passEnding: "partial",
		reportGaps: [{ reason: "earlierRecheck" }],
	})
})

test("keep independent partial read reasons even with no unfinished subjects", () => {
	const checkpoint = completedRead()
	checkpoint.isGuidanceIncomplete = true
	checkpoint.pass.isStaticAnalysisIncomplete = true
	if (checkpoint.architecture) {
		checkpoint.architecture.isArchitectureIncomplete = true
	}
	// Preserve coverage from stages that run after the finder.
	const result = fixtureReadOutcome(checkpoint, true)
	expect(result.passEnding).toBe("partial")
	expect(result.reportGaps.map((gap) => gap.reason).sort()).toEqual([
		"architecture",
		"earlierRecheck",
		"guidance",
		"static",
	])
	expect(toPartialInspectionFields(true, { gaps: result.reportGaps }).reportGaps).toEqual(result.reportGaps)
})

test("never publish a partial read without a stored reason, including an older checkpoint", () => {
	const checkpoint = completedRead()
	for (const [status, reason] of [
		["partial", "error"],
		["refused", "provider"],
		["stoppedAtBudget", "budget"],
	] as const) {
		checkpoint.pass.ending = { status, riskPlaces: [] }
		expect(fixtureReadOutcome(checkpoint, false).reportGaps).toEqual([{ reason }])
	}
	// Keep a fallback when the checkpoint itself or the original coverage list is lost.
	checkpoint.pass.ending = null
	expect(fixtureReadOutcome(checkpoint, false)).toEqual({ passEnding: "partial", reportGaps: [{ reason: "error" }] })
	for (const gaps of [undefined, null, []]) {
		expect(toPartialInspectionFields(true, { gaps }).reportGaps).toEqual([{ reason: "error" }])
	}
	expect(toPartialInspectionFields(false)).toEqual({})
})
