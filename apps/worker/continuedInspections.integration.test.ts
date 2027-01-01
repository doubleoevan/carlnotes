// a new Inspection after one that was interrupted, on a real database. it goes on at the old commit, sends only the
// requests that are still open, and counts from zero under a limit of its own
import { expect, spyOn } from "bun:test"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import type {
	InspectionFindingPassCheckpoint,
	StoredCheckpointOptions,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { publishRecoveredInspection } from "@carlnotes/pipeline/inspections/inspectionPublication"
import {
	INSPECTION_FIXTURE_COMMIT_SHA,
	loadCommittedCents,
	loadInspectionRow,
	updateInspectionRow,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	NEWEST_COMMIT_SHA,
	pinOnMovedBranch,
	setUpInspectionRecoveryTests,
	startOnMovedBranch,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import type { FileRequest } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { toCheckReply, toRequestName } from "./findingCheckTestFixtures"
import {
	countLeadVerdicts,
	expectPaidOnce,
	loadInspectionCost,
	loadModelCalls,
	loadStoredCheckpoint,
	ORDER_FILE_COUNT,
	ORDER_FILES,
	REPLY_DOLLARS,
	seedSharedRead,
	startChecks,
	startFindingActivity,
	stubSharedReadServices,
	testOnDatabase,
	WHOLE_READ_REQUEST_COUNT,
	withStoredRevision,
} from "./parallelFileReadTestFixtures"

setUpInspectionRecoveryTests()

// what an interrupted Inspection spent, far more than the $30 that the next one may spend
const EARLIER_SPENT_CENTS = 46_904

testOnDatabase("finish what an Inspection without credit left open, after the branch moved on", async (options) => {
	// interrupt the first Inspection once it has reported the issue of one file
	await seedSharedRead(options, ORDER_FILES)
	const { paidRequestCount, pass } = await interruptRead(options, {
		isLastAnswer: ({ kind, file }) => kind === "judgment" && file === "orders2",
		spentCents: EARLIER_SPENT_CENTS,
	})
	expect(pass.findings.map((finding) => finding.filePath)).toContain("src/orders2.ts")
	expect(Object.keys(pass.leadDecisions ?? {}).length).toBeLessThan(ORDER_FILE_COUNT)

	// expect both to pay for as many requests as one read without an interruption, and the next one for its own alone
	const nextInspectionOptions = await continueInspection(options)
	const { inspectionId } = nextInspectionOptions.charge
	const { requests } = stubSharedReadServices(ORDER_FILES, toCheckReply)
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
	expect(paidRequestCount + requests.length).toBe(WHOLE_READ_REQUEST_COUNT)
	await expectPaidOnce(inspectionId, requests)

	// expect the verdicts and issues of the interrupted one unchanged beside the new ones
	const nextFindingPass = (await loadStoredCheckpoint(nextInspectionOptions)).pass
	expect(nextFindingPass.leadDecisions).toMatchObject(pass.leadDecisions ?? {})
	expect(nextFindingPass.findings).toEqual(expect.arrayContaining(pass.findings))
	expect(await countLeadVerdicts(nextInspectionOptions)).toBe(ORDER_FILE_COUNT)
	expect(nextFindingPass.spentDollars).toBeCloseTo(requests.length * REPLY_DOLLARS)

	// expect every second check and a complete report
	expect(await startChecks(inspectionId).ending).toBe("done")
	expect(requests.filter((request) => toRequestName(request) === "second check")).toHaveLength(
		nextFindingPass.findings.length,
	)
	expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
	const nextInspection = await loadInspectionRow(inspectionId)
	expect(nextInspection).toMatchObject({ reportGaps: null, inheritedCents: EARLIER_SPENT_CENTS })
	expect(Number(nextInspection.cost)).toBeCloseTo(requests.length * REPLY_DOLLARS, 5)
})

testOnDatabase("a continued Inspection that uses up its own limit is not continued again", async (options) => {
	// interrupt the first Inspection in its file read, and leave the next one room for one hold and a few answers
	await seedSharedRead(options, ORDER_FILES)
	await interruptRead(options, { isLastAnswer: isAnswerNumber(3), spentCents: EARLIER_SPENT_CENTS })
	const nextInspectionOptions = await continueInspection(options, 110)
	const { inspectionId } = nextInspectionOptions.charge
	const { requests } = stubSharedReadServices(ORDER_FILES)
	expect(await startFindingActivity(inspectionId).passEnding).toBe("stoppedAtBudget")
	expect(requests.length).toBeGreaterThan(1)
	expect(await loadCommittedCents(inspectionId)).toBeLessThanOrEqual(110)

	// expect that gap in its report, and the start after it on the newest commit
	expect(await publishRecoveredInspection({ inspectionId })).toBe("published")
	expect((await loadInspectionRow(inspectionId)).reportGaps).toContainEqual({ reason: "budget" })
	expect(await pinOnMovedBranch(await startNextInspection(options))).toBe(NEWEST_COMMIT_SHA)
})

testOnDatabase("three interruptions in a row pay for each verdict once, each within its own limit", async (options) => {
	// interrupt the first Inspection and the two after it, each with all but one cent of its limit spent
	const findingLimitCents = 330
	const spentCents = findingLimitCents - 1
	await seedSharedRead(options, ORDER_FILES, findingLimitCents)
	let nextInspectionOptions = options
	let paidRequestCount = 0
	// expect each of them to pay for the answers it got, and the next start to continue it
	for (const answerCount of [14, 6, 5]) {
		const interruptedRead = await interruptRead(nextInspectionOptions, {
			isLastAnswer: isAnswerNumber(answerCount),
			spentCents,
		})
		expect(interruptedRead.paidRequestCount).toBe(answerCount)
		paidRequestCount += answerCount
		nextInspectionOptions = await continueInspection(options, findingLimitCents)
	}

	// expect the last one to send what is left, and the record of what all three spent
	const { inspectionId } = nextInspectionOptions.charge
	const { requests } = stubSharedReadServices(ORDER_FILES)
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
	expect(paidRequestCount + requests.length).toBe(WHOLE_READ_REQUEST_COUNT)
	await expectPaidOnce(inspectionId, requests)
	expect(await countLeadVerdicts(nextInspectionOptions)).toBe(ORDER_FILE_COUNT)
	expect((await loadInspectionRow(inspectionId)).inheritedCents).toBe(3 * spentCents)
})

testOnDatabase("a restarted worker keeps the limit and the counter of a continued Inspection", async (options) => {
	// interrupt the first Inspection after its first judgments
	await seedSharedRead(options, ORDER_FILES)
	const { paidRequestCount } = await interruptRead(options, {
		isLastAnswer: isAnswerNumber(14),
		spentCents: EARLIER_SPENT_CENTS,
	})
	const nextInspectionOptions = await continueInspection(options)
	const { inspectionId } = nextInspectionOptions.charge

	// stop one worker at its first request, right after the takeover, and the next one after three answers
	for (const answerCount of [0, 3]) {
		// answer as many requests
		let sentRequestCount = 0
		stubSharedReadServices(ORDER_FILES, async () => {
			sentRequestCount++
			if (sentRequestCount <= answerCount) {
				return undefined
			}
			// hold every later one, and end the worker's time to finish
			worker.endShutdownGrace()
			return new Promise<never>(() => {})
		})

		// expect the shutdown to end its attempt
		const worker = startFindingActivity(inspectionId)
		await expect(worker.passEnding).rejects.toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE })

		// expect the same limit, and the counter at what this Inspection has paid so far
		const { pass } = await loadStoredCheckpoint(await withStoredRevision(nextInspectionOptions))
		expect(pass.budgetDollars).toBe(30)
		expect(pass.spentDollars).toBeCloseTo(await loadInspectionCost(inspectionId), 5)
		expect(pass.spentDollars > 0).toBe(answerCount > 0)
	}

	// expect the third worker to finish, with each verdict paid once
	stubSharedReadServices(ORDER_FILES)
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
	const nextPaidRequestCount = (await loadModelCalls(inspectionId)).filter((modelCall) => modelCall.costDollars).length
	expect(paidRequestCount + nextPaidRequestCount).toBe(WHOLE_READ_REQUEST_COUNT)
	expect(await loadInspectionCost(inspectionId)).toBeCloseTo(nextPaidRequestCount * REPLY_DOLLARS, 5)
	expect(await countLeadVerdicts(await withStoredRevision(nextInspectionOptions))).toBe(ORDER_FILE_COUNT)
})

type IsLastAnswer = (request: FileRequest, sentRequestCount: number) => boolean
type InterruptedRead = { paidRequestCount: number; pass: InspectionFindingPassCheckpoint }

// match the answer with this number, counted from one
function isAnswerNumber(answerNumber: number): IsLastAnswer {
	return (_request, sentRequestCount) => sentRequestCount === answerNumber
}

// run an Inspection's pass until its account has no credit, publish the report as the workflow does after an hour, and
// let the row say that the pass spent these cents
async function interruptRead(
	options: StoredCheckpointOptions,
	{ isLastAnswer, spentCents }: { isLastAnswer: IsLastAnswer; spentCents: number },
): Promise<InterruptedRead> {
	const { inspectionId } = options.charge
	// skip the waits between the tries of one request
	spyOn(Bun, "sleep").mockImplementation(async () => {})

	// answer every request up to the last one, and refuse each one after it
	let hasCredit = true
	let sentRequestCount = 0
	stubSharedReadServices(ORDER_FILES, (request) => {
		if (!hasCredit) {
			return toOutOfCreditResponse()
		}
		// let the last answer use up the credit
		sentRequestCount++
		hasCredit = !isLastAnswer(request, sentRequestCount)
	})

	// expect a pause, as in any outage, within the Inspection's own limit
	expect(await startFindingActivity(inspectionId).passEnding).toBe("outage")
	const { findingBudgetCents } = await loadInspectionRow(inspectionId)
	expect(await loadCommittedCents(inspectionId)).toBeLessThanOrEqual(findingBudgetCents ?? 0)
	const { pass } = await loadStoredCheckpoint(await withStoredRevision(options))
	expect(await publishRecoveredInspection({ inspectionId, gaps: [{ reason: "outage" }] })).toBe("published")

	// expect each request paid or free, and none open
	const modelCalls = await loadModelCalls(inspectionId)
	expect(modelCalls.every((modelCall) => modelCall.pendingCents === 0)).toBe(true)
	await updateInspectionRow(options.charge.inspectionId, { finderCommittedCents: String(spentCents) })
	return { paidRequestCount: modelCalls.filter((modelCall) => modelCall.costDollars).length, pass }
}

// refuse a request as the model proxy does for an Anthropic account without credit
function toOutOfCreditResponse(): Response {
	const refusalMessage =
		"litellm.BadRequestError: AnthropicException - Your credit balance is too low to access the Anthropic API."
	return Response.json({ error: { message: refusalMessage, type: "invalid_request_error" } }, { status: 400 })
}

// start the Topic's next Inspection and expect it on the commit of the interrupted one
async function continueInspection(
	options: StoredCheckpointOptions,
	findingBudgetCents?: number,
): Promise<StoredCheckpointOptions> {
	const nextInspectionOptions = await startNextInspection(options)
	expect(await pinOnMovedBranch(nextInspectionOptions)).toBe(INSPECTION_FIXTURE_COMMIT_SHA)
	await seedSharedRead(nextInspectionOptions, ORDER_FILES, findingBudgetCents)
	return nextInspectionOptions
}

// start an Inspection with the same model after the branch moved on
async function startNextInspection(options: StoredCheckpointOptions): Promise<StoredCheckpointOptions> {
	const nextInspectionOptions = await startOnMovedBranch(options)
	await updateInspectionRow(nextInspectionOptions.charge.inspectionId, {
		readAlias: "fixture",
		pinnedInspectionModel: "anthropicStandard",
	})
	return nextInspectionOptions
}
