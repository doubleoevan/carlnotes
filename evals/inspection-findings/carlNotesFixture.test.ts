// the CarlNotes fixture tests. the dogfood score requires the pinned worker registration, every required path,
// the completed aiCalls and capacityAndDeploys sessions and no finding on a guarded model call
import { expect, test } from "bun:test"
import { FINDING_TYPE_SUBJECTS } from "@carlnotes/contracts/inspections"
import type { VerifiedInspectionFinding } from "@carlnotes/pipeline/inspections/verifyInspectionFinding"
import { scoreCarlNotesFixture } from "./carlNotesFixture"
import { toTestInspectionFinding } from "./inspectionEvalTestFixtures"

test("dogfood requires the pinned registration, both completed sessions and no guarded flags", () => {
	// a dry plan never implies that the finder read the expected paths
	const requiredPaths = scoreCarlNotesFixture({ snapshotFiles: new Map() }).missingPaths
	expect(requiredPaths).toContain("apps/worker/temporalWorkers.ts")
	const fixture = { snapshotFiles: new Map(requiredPaths.map((path) => [path, "synthetic"])) }
	expect(scoreCarlNotesFixture(fixture).isBarMet).toBe(false)

	// require the sharedWorkerPool finding at the pinned worker registration
	const workerInspectionFinding: VerifiedInspectionFinding = {
		...toTestInspectionFinding("apps/worker/temporalWorkers.ts", "createMainWorkers"),
		findingType: "sharedWorkerPool",
		subject: "capacityAndDeploys",
		focusLine: 262,
	}
	const pass = {
		inspectionFindings: [workerInspectionFinding],
		passEnding: "finished" as const,
		unfinishedSubjects: [],
		coveredPathsBySubject: new Map([
			["aiCalls", new Set(requiredPaths)],
			["capacityAndDeploys", new Set(requiredPaths)],
		]),
	}
	expect(scoreCarlNotesFixture(fixture, pass).isBarMet).toBe(true)
	for (const inspectionFindings of [
		[],
		[workerInspectionFinding, workerInspectionFinding],
		[{ ...workerInspectionFinding, focusLine: 118 }],
	]) {
		expect(scoreCarlNotesFixture(fixture, { ...pass, inspectionFindings }).isBarMet).toBe(false)
	}
	expect(scoreCarlNotesFixture(fixture, { ...pass, unfinishedSubjects: ["aiCalls"] }).isBarMet).toBe(false)

	// a generic duplicate on a guarded call fails just like the specific finding
	const filePath = "packages/pipeline/inspections/inspectionFindingTurn.ts"
	for (const findingType of ["unboundedModelConcurrency", "unboundedFanOut"] as const) {
		const guardedCallInspectionFinding = {
			...workerInspectionFinding,
			filePath,
			findingType,
			subject: FINDING_TYPE_SUBJECTS[findingType],
		}
		expect(
			scoreCarlNotesFixture(fixture, {
				...pass,
				inspectionFindings: [workerInspectionFinding, guardedCallInspectionFinding],
			}),
		).toMatchObject({
			guardedModelCallFindingCount: 1,
			isBarMet: false,
		})
	}
	pass.coveredPathsBySubject.get("aiCalls")?.delete(filePath)
	expect(scoreCarlNotesFixture(fixture, pass)).toMatchObject({ missingPaths: [filePath], isBarMet: false })
})
