// how the shared file read goes on after an outage, a stopped, killed or interrupted worker, a lost response and a
// checkpoint of the version before it, on a real database
import { expect, spyOn } from "bun:test"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import {
	createStoredCheckpointStore,
	type StoredCheckpointOptions,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { loadCommittedCents } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { toOrderFiles } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import {
	countLeadVerdicts,
	countSavedFileNotes,
	expectPaidOnce,
	keepRequestsOpen,
	loadInspectionCost,
	loadModelCalls,
	loadStoredCheckpoint,
	OPEN_REQUEST_KINDS,
	ORDER_FILE_COUNT,
	ORDER_FILES,
	REPLY_DOLLARS,
	seedSharedRead,
	startFindingActivity,
	stubSharedReadServices,
	testOnDatabase,
	withStoredRevision,
} from "./parallelFileReadTestFixtures"

setUpInspectionRecoveryTests()

// one architecture read, ten file reads, ten judgments, and a follow-up and two session turns for three files
const WHOLE_READ_REQUEST_COUNT = 30
// a response that never arrives, and one that breaks off after its headers
const LOST_REPLIES = {
	lost: (): Response => {
		throw new Error("socket closed")
	},
	"cut off": (): Response => {
		const socketError = Object.assign(new Error("socket closed"), { code: "ECONNRESET" })
		return new Response(new ReadableStream({ pull: (stream) => stream.error(socketError) }))
	},
}

for (const kind of OPEN_REQUEST_KINDS) {
	testOnDatabase(
		`pause on an outage with eight of kind ${kind} open, then read only what is missing`,
		async (options) => {
			const { inspectionId } = options.charge
			await seedSharedRead(options, ORDER_FILES)
			// skip the waits between the tries of one request
			spyOn(Bun, "sleep").mockImplementation(async () => {})
			const openRequests = keepRequestsOpen(kind)
			let isProviderDown = false
			const provider = stubSharedReadServices(ORDER_FILES, async (request) => {
				await openRequests.beforeReply(request)
				return isProviderDown ? Response.json({ error: { message: "overloaded" } }, { status: 503 }) : undefined
			})
			// refuse the eight open requests and every one after them
			const activityAttempt = startFindingActivity(inspectionId)
			await openRequests.untilAllOpen
			isProviderDown = true
			openRequests.answerAll()
			expect(await activityAttempt.passEnding).toBe("outage")

			// expect no open hold and no charge for a refused request
			const refusedCalls = (await loadModelCalls(inspectionId)).filter((call) => call.status !== "succeeded")
			expect(refusedCalls.length).toBeGreaterThanOrEqual(8)
			expect(refusedCalls.every((call) => call.pendingCents === 0 && !call.costDollars)).toBe(true)

			// go on once the provider answers again
			isProviderDown = false
			expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
			await expectWholeRead(options, provider.requests.length - refusedCalls.length)
		},
	)

	testOnDatabase(`save every open ${kind} while the worker stops, then read only what is missing`, async (options) => {
		const { inspectionId } = options.charge
		await seedSharedRead(options, ORDER_FILES)
		const openRequests = keepRequestsOpen(kind)
		const provider = stubSharedReadServices(ORDER_FILES, openRequests.beforeReply)
		const activityAttempt = startFindingActivity(inspectionId)
		await openRequests.untilAllOpen

		// let the open requests finish inside the worker's grace
		const sentRequestCount = provider.requests.length
		activityAttempt.stopWorker()
		openRequests.answerAll()
		await expect(activityAttempt.passEnding).rejects.toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE })
		expect(provider.requests).toHaveLength(sentRequestCount)
		await expectPaidOnce(inspectionId, provider.requests)

		// expect the next worker to repeat nothing
		expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
		await expectWholeRead(options, provider.requests.length)
	})

	testOnDatabase(`send eight interrupted requests of kind ${kind} again after the worker's grace`, async (options) => {
		const { inspectionId } = options.charge
		await seedSharedRead(options, ORDER_FILES)
		const openRequests = keepRequestsOpen(kind)
		const provider = stubSharedReadServices(ORDER_FILES, openRequests.beforeReply)
		const activityAttempt = startFindingActivity(inspectionId)
		await openRequests.untilAllOpen
		const committedCentsBefore = await loadCommittedCents(inspectionId)

		// interrupt all eight once the grace is over
		activityAttempt.endShutdownGrace()
		await expect(activityAttempt.passEnding).rejects.toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE })

		// expect the stopping worker to close the requests that it interrupted, so that any version can go on
		const interruptedCalls = (await loadModelCalls(inspectionId)).filter((call) => call.status !== "succeeded")
		expect(interruptedCalls.map((call) => [call.status, call.pendingCents])).toEqual(Array(8).fill(["failed", 0]))

		// expect the next worker to send only the interrupted requests and the missing ones
		expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
		await expectWholeRead(options, provider.requests.length - 8)

		// never give an interrupted request's step number away, and keep its hold in the committed amount
		expect(new Set(interruptedCalls.map((call) => call.step)).size).toBe(8)
		expect(await loadCommittedCents(inspectionId)).toBeGreaterThanOrEqual(committedCentsBefore)
	})

	testOnDatabase(
		`go on after a crash between two answers of kind ${kind} and refuse the dead worker`,
		async (options) => {
			const { inspectionId } = options.charge
			await seedSharedRead(options, ORDER_FILES)
			const openRequests = keepRequestsOpen(kind)
			const provider = stubSharedReadServices(ORDER_FILES, openRequests.beforeReply)
			const killedAttempt = startFindingActivity(inspectionId).passEnding.catch((error: unknown) => error)
			await openRequests.untilAllOpen

			// save one of the eight answers and let the worker send its last request of this kind
			const countSavedResponses = (): Promise<number> =>
				kind === "fileRead" ? countSavedFileNotes(inspectionId) : countLeadVerdicts(options)
			const savedResponseCount = await countSavedResponses()
			openRequests.answerOne()
			while (provider.requests.filter((sentRequest) => sentRequest.kind === kind).length < ORDER_FILE_COUNT) {
				await Bun.sleep(20)
			}
			expect(await countSavedResponses()).toBeGreaterThan(savedResponseCount)

			// leave that worker with eight open requests and without any clean-up
			expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")

			// refuse the late answers of the dead worker
			const checkpoint = await loadStoredCheckpoint(options)
			openRequests.answerAll()
			expect(await killedAttempt).toBeInstanceOf(Error)
			expect((await loadStoredCheckpoint(options)).pass).toEqual(checkpoint.pass)
			expect(await countLeadVerdicts(options)).toBe(ORDER_FILE_COUNT)

			// expect at most one charge for each request
			const paidCalls = (await loadModelCalls(inspectionId)).filter((call) => call.costDollars)
			expect(paidCalls.length).toBeLessThanOrEqual(provider.requests.length)
			expect(await loadInspectionCost(inspectionId)).toBeCloseTo(paidCalls.length * REPLY_DOLLARS, 5)
		},
	)

	for (const [lossKind, loseReply] of Object.entries(LOST_REPLIES)) {
		testOnDatabase(`keep the other answers and stop paying after a ${lossKind} ${kind}`, async (options) => {
			const { inspectionId } = options.charge
			await seedSharedRead(options, ORDER_FILES)
			const openRequests = keepRequestsOpen(kind)
			let lostRequestFile: string | undefined
			const provider = stubSharedReadServices(ORDER_FILES, async (request) => {
				// lose the reply of one open request while its worker runs
				const isOpenRequest =
					request.kind === kind && provider.requests.filter((sentRequest) => sentRequest.kind === kind).length > 1
				await openRequests.beforeReply(request)
				// answer every other request as usual
				if (isOpenRequest && !lostRequestFile) {
					lostRequestFile = request.file
					return loseReply()
				}
				return undefined
			})

			// answer the other seven
			const activityAttempt = startFindingActivity(inspectionId)
			await openRequests.untilAllOpen
			const sentRequestCount = provider.requests.length
			openRequests.answerAll()
			await expect(activityAttempt.passEnding).rejects.toThrow()

			// expect one open bill and no request from the next attempt
			const openCalls = (await loadModelCalls(inspectionId)).filter((call) => call.status !== "succeeded")
			expect(openCalls).toHaveLength(1)
			expect(openCalls[0]?.pendingCents).toBeGreaterThan(0)
			// start the next attempt
			await expect(startFindingActivity(inspectionId).passEnding).rejects.toThrow()
			expect(provider.requests).toHaveLength(sentRequestCount)
			expect(await loadInspectionCost(inspectionId)).toBeCloseTo((sentRequestCount - 1) * REPLY_DOLLARS, 5)
		})
	}
}

testOnDatabase("go on in the middle of a judgment from a checkpoint of the version before", async (options) => {
	const { inspectionId } = options.charge
	const orderFiles = toOrderFiles(3)
	await seedSharedRead(options, orderFiles)
	// stop the worker while the third file waits for its follow-up alone
	let hasResumed = false
	const followUpSent = Promise.withResolvers<void>()
	const provider = stubSharedReadServices(orderFiles, async ({ kind }) => {
		// never answer the first follow-up
		if (kind === "followUp" && !hasResumed) {
			followUpSent.resolve()
			await new Promise(() => {})
		}
		return undefined
	})

	// let the other two files settle first
	const activityAttempt = startFindingActivity(inspectionId)
	await followUpSent.promise
	while ((await countLeadVerdicts(options)) < 2) {
		await Bun.sleep(20)
	}
	activityAttempt.endShutdownGrace()
	await expect(activityAttempt.passEnding).rejects.toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE })

	// store the one open conversation where the version before kept it
	const { pass, ...checkpoint } = await loadStoredCheckpoint(options)
	const { openFileJudgments, reportingFilePaths: _, ...storedPass } = pass
	const openJudgment = openFileJudgments?.["src/orders3.ts"]
	expect(openJudgment?.activeAnalysis?.cursor).toBe(0)
	await createStoredCheckpointStore(await withStoredRevision(options)).write(
		{ ...checkpoint, pass: { ...storedPass, ...openJudgment } },
		0,
	)

	// expect the follow-up again, then the tool session, and no judgment twice
	const sentRequestCount = provider.requests.length
	hasResumed = true
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
	expect(provider.requests.slice(sentRequestCount).map(({ kind, file }) => `${kind} ${file}`)).toEqual([
		"followUp orders3",
		"session orders3",
		"session orders3",
	])
	expect(await countLeadVerdicts(options)).toBe(3)
})

// expect every file read and judged with the same number of paid requests as a run without an interruption
async function expectWholeRead(options: StoredCheckpointOptions, paidRequestCount: number): Promise<void> {
	const { inspectionId } = options.charge
	const modelCalls = await loadModelCalls(inspectionId)
	expect(paidRequestCount).toBe(WHOLE_READ_REQUEST_COUNT)
	expect(modelCalls.filter((call) => call.status === "succeeded")).toHaveLength(WHOLE_READ_REQUEST_COUNT)
	expect(modelCalls.every((call) => call.pendingCents === 0)).toBe(true)

	// expect a step number of its own for each answer, and one charge
	const stepNumbers = modelCalls.flatMap(({ status, role, step }) =>
		status === "succeeded" && role !== "architecture" ? [step] : [],
	)
	expect(new Set(stepNumbers).size).toBe(stepNumbers.length)
	expect(await loadInspectionCost(inspectionId)).toBeCloseTo(WHOLE_READ_REQUEST_COUNT * REPLY_DOLLARS, 5)
	expect(await countSavedFileNotes(inspectionId)).toBe(ORDER_FILE_COUNT)
	expect(await countLeadVerdicts(options)).toBe(ORDER_FILE_COUNT)
}
