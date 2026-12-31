// a finding pass that goes on from a position with the files of each lead decision beside it, as earlier versions stored
// them, and the decisions that its finished read stores for the next Inspection, on a real database
import { expect } from "bun:test"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import type { InspectionCheckpoint } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import type { LeadDecisions } from "@carlnotes/pipeline/inspections/inspectionLeads"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { type LeadDecisionFiles, unpackLeadDecisions } from "@carlnotes/pipeline/inspections/leadDecisionFiles"
import { and, eq } from "drizzle-orm"
import {
	expectPaidOnce,
	loadStoredCheckpoint,
	ORDER_FILE_COUNT,
	ORDER_FILES,
	seedSharedRead,
	startFindingActivity,
	stubSharedReadServices,
	testOnDatabase,
	WHOLE_READ_REQUEST_COUNT,
} from "./parallelFileReadTestFixtures"

setUpInspectionRecoveryTests()

testOnDatabase("go on from a position that an earlier version stored, and ask no lead twice", async (options) => {
	const { inspectionId } = options.charge
	await seedSharedRead(options, ORDER_FILES)

	// stop the first worker at its fourth judgment
	let judgmentCount = 0
	const provider = stubSharedReadServices(ORDER_FILES, ({ kind }) => {
		if (kind === "judgment" && ++judgmentCount === 4) {
			firstAttempt.stopWorker()
		}
		return undefined
	})

	// run until the stop
	const firstAttempt = startFindingActivity(inspectionId)
	await expect(firstAttempt.passEnding).rejects.toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE })

	// store each decision with its own files, and expect some leads still open
	const earlierLeadDecisions = await storeFilesBesideLeadDecisions(inspectionId)
	const earlierLeadDecisionCount = Object.keys(earlierLeadDecisions).length
	expect(earlierLeadDecisionCount).toBeGreaterThan(0)
	expect(earlierLeadDecisionCount).toBeLessThan(ORDER_FILE_COUNT)

	// expect as many requests as a read without an interruption, each paid once
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
	expect(provider.requests).toHaveLength(WHOLE_READ_REQUEST_COUNT)
	await expectPaidOnce(inspectionId, provider.requests)

	// expect the earlier decisions unchanged beside the new ones
	const { leadDecisions = {} } = (await loadStoredCheckpoint(options)).pass
	expect(leadDecisions).toMatchObject(earlierLeadDecisions)
	expect(Object.keys(leadDecisions)).toHaveLength(ORDER_FILE_COUNT)

	// load the evidence that the finished read stored
	const [inspectionRow] = await db
		.select({ readEvidence: inspections.readEvidence })
		.from(inspections)
		.where(eq(inspections.id, inspectionId))

	// expect the position and the read's evidence to store each file once and to restore every decision
	const storedPosition = await readStoredPosition(inspectionId)
	for (const passOrReadEvidence of [storedPosition.pass, inspectionRow?.readEvidence]) {
		const packedPassOrReadEvidence = passOrReadEvidence as {
			leadDecisions: LeadDecisions
			leadDecisionFiles: LeadDecisionFiles
		}
		// join the path and the hash of each file
		const storedFileKeys = packedPassOrReadEvidence.leadDecisionFiles.files.map((storedFile) => storedFile.join(" "))
		expect(new Set(storedFileKeys).size).toBe(storedFileKeys.length)
		expect(unpackLeadDecisions(packedPassOrReadEvidence).leadDecisions).toEqual(leadDecisions)
	}
})

// read the position as the database stores it
async function readStoredPosition(inspectionId: string): Promise<InspectionCheckpoint> {
	const [positionStep] = await db
		.select({ payload: inspectionSteps.payload })
		.from(inspectionSteps)
		.where(isPositionStepOf(inspectionId))
	return positionStep?.payload as InspectionCheckpoint
}

// store the files of each decision beside it, as earlier versions did, and return the decisions
async function storeFilesBesideLeadDecisions(inspectionId: string): Promise<LeadDecisions> {
	const storedPosition = await readStoredPosition(inspectionId)
	const findingPass = unpackLeadDecisions(storedPosition.pass)

	// replace the stored position
	await db
		.update(inspectionSteps)
		.set({ payload: { ...storedPosition, pass: findingPass } })
		.where(isPositionStepOf(inspectionId))
	return findingPass.leadDecisions ?? {}
}

// match the one step that holds an Inspection's position
function isPositionStepOf(inspectionId: string): ReturnType<typeof and> {
	return and(eq(inspectionSteps.inspectionId, inspectionId), eq(inspectionSteps.stepKey, "cursor"))
}
