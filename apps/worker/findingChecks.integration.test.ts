// how the checks of an Inspection's findings go on after their time ran out or a response was lost, on a real database
import { expect, spyOn } from "bun:test"
import { MAX_PARALLEL_CHECKS } from "@carlnotes/pipeline/inspections/inspectionCheckOrder"
import {
	createStoredCheckpointStore,
	type InspectionCheckpoint,
	type StoredCheckpointOptions,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { toInspectionCheckpointFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { inspectionAttempt } from "@carlnotes/server/inspectionRetry"
import { MockActivityEnvironment } from "@temporalio/testing"
import { DefaultLogger } from "@temporalio/worker"
import {
	type BeforeReply,
	loadInspectionCost,
	loadModelCalls,
	loadStoredCheckpoint,
	REPLY_DOLLARS,
	seedSharedRead,
	stubSharedReadServices,
	testOnDatabase,
	toMessageResponse,
	withStoredRevision,
} from "./parallelFileReadTestFixtures"
import { recheckInspectionFindingsActivity } from "./workflows/runInspectionActivities"

setUpInspectionRecoveryTests()

// twenty findings in a file each, of which four are checked before an attempt waits with eight open requests
const FINDING_COUNT = 20
const ANSWERED_COUNT = 4
const SNAPSHOT_FILES = new Map(
	Array.from({ length: FINDING_COUNT }, (_, i) => [`src/work${i}.ts`, "export const load = () => orders"]),
)
const toCheckReply = (): Response =>
	toMessageResponse(JSON.stringify({ confirmed: true, guidance: "Load one page at a time." }))

// stop the first attempt at the end of its time, and as a deploy stops its worker
for (const cancelReason of ["TIMED_OUT", "WORKER_SHUTDOWN"] as const) {
	testOnDatabase(`${cancelReason}: the next attempt goes on with the open checks`, async (options) => {
		const { inspectionId } = options.charge
		const seededDollars = await seedReportedFindings(options)
		const openChecks = holdFirstAttempt()
		const provider = stubSharedReadServices(SNAPSHOT_FILES, openChecks.beforeReply)
		// stop the first attempt while eight checks are open
		const firstAttempt = startChecks(inspectionId, 1)
		await openChecks.untilAllOpen
		firstAttempt.cancel(cancelReason)
		expect(await firstAttempt.ending).toBe("failed")
		expect(await countCheckedFindings(options)).toBe(ANSWERED_COUNT)

		// expect the rest from the second attempt, with each stopped request closed without a charge
		expect(await startChecks(inspectionId, 2).ending).toBe("done")
		expect(await countCheckedFindings(options)).toBe(FINDING_COUNT)
		expect(provider.mostOpenRequests()).toBe(MAX_PARALLEL_CHECKS)
		expect(provider.requests).toHaveLength(FINDING_COUNT + MAX_PARALLEL_CHECKS)
		await expectPaidChecks(inspectionId, seededDollars, { closed: MAX_PARALLEL_CHECKS, lost: 0 })
	})
}

testOnDatabase("an attempt past its deadline sends and saves nothing beside the next one", async (options) => {
	const { inspectionId } = options.charge
	const seededDollars = await seedReportedFindings(options)
	// answer the second attempt once the first has ended
	const firstEnding = Promise.withResolvers<void>()
	const openChecks = holdFirstAttempt(async () => {
		openChecks.answerAll()
		await firstEnding.promise
	})
	const provider = stubSharedReadServices(SNAPSHOT_FILES, openChecks.beforeReply)
	const firstAttempt = startChecks(inspectionId, 1)
	await openChecks.untilAllOpen

	// start the second attempt before the worker cancels the first one, whose answers then arrive late
	firstAttempt.endTime()
	const secondAttempt = startChecks(inspectionId, 2)
	expect(await firstAttempt.ending).toBe("failed")
	firstEnding.resolve()
	expect(await secondAttempt.ending).toBe("done")

	// expect no late answer among the results and no charge for one
	expect(await countCheckedFindings(options)).toBe(FINDING_COUNT)
	expect(provider.requests).toHaveLength(FINDING_COUNT + MAX_PARALLEL_CHECKS)
	await expectPaidChecks(inspectionId, seededDollars, { closed: MAX_PARALLEL_CHECKS, lost: 0 })
})

testOnDatabase("a check that loses its response is sent again in the same attempt", async (options) => {
	const { inspectionId } = options.charge
	const seededDollars = await seedReportedFindings(options)
	// skip the wait before a request is sent again
	const { sleep } = Bun
	spyOn(Bun, "sleep").mockImplementation((waitMs) => sleep(Number(waitMs) > 1000 ? 0 : waitMs))
	// lose the second response at the gateway and the third on its connection
	let requestCount = 0
	const provider = stubSharedReadServices(SNAPSHOT_FILES, () => {
		requestCount++
		if (requestCount === 3) {
			throw Object.assign(new Error("dropped"), { code: "ECONNRESET" })
		}
		return requestCount === 2 ? new Response("", { status: 502 }) : toCheckReply()
	})

	// expect every check from the first attempt
	expect(await startChecks(inspectionId, 1).ending).toBe("done")
	expect(await countCheckedFindings(options)).toBe(FINDING_COUNT)
	expect(provider.requests).toHaveLength(FINDING_COUNT + 2)
	await expectPaidChecks(inspectionId, seededDollars, { closed: 2, lost: 2 })
})

// save a finished read that reports one finding in each file, and return what it has cost
async function seedReportedFindings(options: StoredCheckpointOptions): Promise<number> {
	await seedSharedRead(options, SNAPSHOT_FILES)
	const checkpoint = toInspectionCheckpointFixture("performance", 1)
	const findings = Array.from({ length: FINDING_COUNT }, (_, i) =>
		toInspectionCheckpointFixture("performance", i).pass.findings.slice(0, 1),
	).flat()
	// set aside $15 for the checks
	const architecture: InspectionCheckpoint["architecture"] = {
		read: { components: [], edges: [], groups: [], riskPlaces: [] },
		dollars: 0,
		sharedLimitDollars: 15,
	}
	const pass = { ...checkpoint.pass, findings, ending: { status: "finished" as const, riskPlaces: [] } }
	await createStoredCheckpointStore(options).write({ ...checkpoint, pass, architecture }, pass.spentDollars)
	return loadInspectionCost(options.charge.inspectionId)
}

// answer the first attempt's first checks and hold the later ones. another attempt gets its answers after beforeAnswer
function holdFirstAttempt(beforeAnswer: () => Promise<void> = async () => {}): {
	untilAllOpen: Promise<void>
	answerAll: () => void
	beforeReply: BeforeReply
} {
	const allChecksOpen = Promise.withResolvers<void>()
	const allAnswersAllowed = Promise.withResolvers<void>()
	let firstAttemptContext: unknown
	let firstAttemptCount = 0
	return {
		untilAllOpen: allChecksOpen.promise,
		answerAll: allAnswersAllowed.resolve,
		beforeReply: async () => {
			// tell the attempts apart by the context that their requests run in
			firstAttemptContext ??= inspectionAttempt.getStore()
			if (inspectionAttempt.getStore() !== firstAttemptContext) {
				await beforeAnswer()
				return toCheckReply()
			}
			// tell the test once as many checks wait as an attempt may keep open
			firstAttemptCount++
			if (firstAttemptCount === ANSWERED_COUNT + MAX_PARALLEL_CHECKS) {
				allChecksOpen.resolve()
			}
			if (firstAttemptCount > ANSWERED_COUNT) {
				await allAnswersAllowed.promise
			}
			return toCheckReply()
		},
	}
}

// start the check step as a worker does. endTime passes its deadline, and cancel stops its open requests too
function startChecks(
	inspectionId: string,
	attempt: number,
): { ending: Promise<"done" | "failed">; endTime: () => void; cancel: MockActivityEnvironment["cancel"] } {
	const activityEnvironment = new MockActivityEnvironment({ attempt }, { logger: new DefaultLogger("ERROR") })
	const attemptContext = {
		metrics: {},
		rates: {},
		deadline: Infinity,
		signal: activityEnvironment.context.cancellationSignal,
	}
	const activityInput = { inspectionId, reservedCents: 60000, isDurable: true }
	const ending = inspectionAttempt.run(attemptContext, () =>
		activityEnvironment.run(recheckInspectionFindingsActivity, activityInput).then(
			() => "done" as const,
			() => "failed" as const,
		),
	)
	const endTime = (): void => {
		attemptContext.deadline = Date.now()
	}
	return { ending, endTime, cancel: activityEnvironment.cancel }
}

// count the reported findings with a second check
async function countCheckedFindings(options: StoredCheckpointOptions): Promise<number> {
	const { pass } = await loadStoredCheckpoint(await withStoredRevision(options))
	return pass.findings.filter((finding) => finding.fixGuidance).length
}

// expect one charge for each finding and no open request
async function expectPaidChecks(
	inspectionId: string,
	seededDollars: number,
	expectedCounts: { closed: number; lost: number },
): Promise<void> {
	const modelCalls = await loadModelCalls(inspectionId)
	const closedCalls = modelCalls.filter((call) => call.status === "failed" && call.costDollars === null)
	expect(modelCalls.filter((call) => call.status === "succeeded")).toHaveLength(FINDING_COUNT)
	expect(modelCalls.every((call) => call.role === "guidance" && call.pendingCents === 0)).toBe(true)
	// tell the lost requests from the stopped ones
	const lostCount = closedCalls.filter((call) => call.isResponseLost).length
	expect({ closed: closedCalls.length, lost: lostCount }).toEqual(expectedCounts)
	expect(await loadInspectionCost(inspectionId)).toBeCloseTo(seededDollars + FINDING_COUNT * REPLY_DOLLARS, 5)
}
