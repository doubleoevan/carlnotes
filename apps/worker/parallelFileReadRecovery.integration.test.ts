// how the shared file read goes on after an outage, a stopped, killed or interrupted worker, a lost response and a
// checkpoint of the version before it, on a real database
import { expect, spyOn } from "bun:test"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { db } from "@carlnotes/db"
import { MAX_LOST_RESPONSES } from "@carlnotes/db/inspectionModelCalls"
import { inspectionModelCalls } from "@carlnotes/db/schema/inspections"
import {
	createStoredCheckpointStore,
	type StoredCheckpointOptions,
} from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { loadCommittedCents } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	pendingInspectionModelAttempt,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { type FileRequestKind, toOrderFiles } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import {
	type BeforeReply,
	countLeadVerdicts,
	countSavedFileNotes,
	expectPaidOnce,
	keepRequestsOpen,
	loadInspectionCost,
	loadModelCalls,
	loadStoredCheckpoint,
	type ModelCall,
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
// a response that never arrives, one that breaks off after its headers, and the failures of a gateway that lost it
const LOST_REPLIES: Record<string, () => Response> = {
	"a closed connection": () => {
		throw new Error("socket closed")
	},
	"a response that breaks off": () => {
		const socketError = Object.assign(new Error("socket closed"), { code: "ECONNRESET" })
		return new Response(new ReadableStream({ pull: (stream) => stream.error(socketError) }))
	},
	"a status 500": () => new Response("", { status: 500 }),
	"a status 502": () => new Response("", { status: 502 }),
	"a status 504": () => new Response("", { status: 504 }),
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
		testOnDatabase(`send a ${kind} again after ${lossKind} and finish the read`, async (options) => {
			const { lostCalls, sentCounts } = await readAfterLostReplies({ options, kind, loseReply, lostRequestCount: 1 })
			expect(lostCalls).toHaveLength(1)
			expect(Object.values(sentCounts)).toContain(2)
		})
	}

	testOnDatabase(`send two of kind ${kind} again that lose their replies at once`, async (options) => {
		const loseReply = LOST_REPLIES["a closed connection"] as () => Response
		const { lostCalls, sentCounts } = await readAfterLostReplies({ options, kind, loseReply, lostRequestCount: 2 })
		expect(lostCalls).toHaveLength(2)
		expect(Object.values(sentCounts).filter((sentCount) => sentCount === 2)).toHaveLength(2)
	})

	// count what one file loses in three tries, or eight open requests and at most seven repeats sent before the last loss
	for (const { failingFiles, fewestLosses, mostLosses } of [
		{ failingFiles: "one file", fewestLosses: 3, mostLosses: 3 },
		{ failingFiles: "every file", fewestLosses: 8, mostLosses: 15 },
	]) {
		testOnDatabase(`pause while each ${kind} of ${failingFiles} loses its reply, then finish`, async (options) => {
			const { inspectionId } = options.charge
			await seedSharedRead(options, ORDER_FILES)
			skipRetryWaits()
			// answer the first request, then lose the replies about the failing files until the provider recovers
			let isGatewayDown = true
			const provider = stubSharedReadServices(ORDER_FILES, (request) => {
				const isFirstRequest = provider.requests.filter((sentRequest) => sentRequest.kind === kind).length === 1
				const isFailingFile = failingFiles === "every file" || request.file === "orders5"
				const isReplyLost = isGatewayDown && request.kind === kind && !isFirstRequest && isFailingFile
				return isReplyLost ? new Response("", { status: 502 }) : undefined
			})

			// expect the pause long before the last loss that the Inspection allows
			expect(await startFindingActivity(inspectionId).passEnding).toBe("outage")
			const lostCallCount = await countLostCalls(inspectionId)
			expect(lostCallCount).toBeGreaterThanOrEqual(fewestLosses)
			expect(lostCallCount).toBeLessThanOrEqual(mostLosses)

			// go on once the gateway answers again
			isGatewayDown = false
			expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
			await expectWholeRead(options, provider.requests.length - lostCallCount)
		})
	}

	testOnDatabase(`end the pass at the last ${kind} that may lose its reply`, async (options) => {
		const { inspectionId } = options.charge
		await seedSharedRead(options, ORDER_FILES)
		await seedLostCalls(inspectionId, MAX_LOST_RESPONSES - 1)
		const provider = stubSharedReadServices(ORDER_FILES, loseOpenRequests(kind, 1).beforeReply)
		await expect(startFindingActivity(inspectionId).passEnding).rejects.toThrow()

		// expect its hold open, no charge for it and no request from the next attempt
		const openCalls = (await loadModelCalls(inspectionId)).filter((call) => call.status === "pending")
		expect(openCalls).toHaveLength(1)
		expect(openCalls[0]?.pendingCents).toBeGreaterThan(0)
		// start the next attempt
		const sentRequestCount = provider.requests.length
		await expect(startFindingActivity(inspectionId).passEnding).rejects.toThrow()
		expect(provider.requests).toHaveLength(sentRequestCount)
		expect(await loadInspectionCost(inspectionId)).toBeCloseTo((sentRequestCount - 1) * REPLY_DOLLARS, 5)
	})
}

for (const lostReplyCount of [2, 3]) {
	testOnDatabase(`read every file after the architecture read loses ${lostReplyCount} replies`, async (options) => {
		const { inspectionId } = options.charge
		await seedSharedRead(options, ORDER_FILES)
		skipRetryWaits()
		// lose the first requests of the Inspection
		const provider = stubSharedReadServices(ORDER_FILES, () =>
			provider.requests.length <= lostReplyCount ? new Response("", { status: 502 }) : undefined,
		)
		expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
		expect(provider.requests.slice(0, lostReplyCount).every((request) => request.kind === "other")).toBe(true)
		expect(await countLostCalls(inspectionId)).toBe(lostReplyCount)
		expect(await countLeadVerdicts(options)).toBe(ORDER_FILE_COUNT)

		// expect the architecture unless its third reply is lost too, as after any other outage
		const { architecture } = await loadStoredCheckpoint(options)
		expect(!!architecture?.isArchitectureIncomplete).toBe(lostReplyCount === 3)
		const paidRequestCount = provider.requests.length - lostReplyCount
		expect(await loadInspectionCost(inspectionId)).toBeCloseTo(paidRequestCount * REPLY_DOLLARS, 5)
	})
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

type ReadAfterLostRepliesOptions = {
	options: StoredCheckpointOptions
	kind: FileRequestKind
	loseReply: () => Response
	lostRequestCount: number
}

// lose the replies of open requests while their worker runs and expect the whole read without a charge for them
async function readAfterLostReplies({
	options,
	kind,
	loseReply,
	lostRequestCount,
}: ReadAfterLostRepliesOptions): Promise<{ lostCalls: ModelCall[]; sentCounts: Record<string, number> }> {
	const { inspectionId } = options.charge
	await seedSharedRead(options, ORDER_FILES)
	skipRetryWaits()
	const lostRequests = loseOpenRequests(kind, lostRequestCount, loseReply)
	const provider = stubSharedReadServices(ORDER_FILES, lostRequests.beforeReply)
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")
	await expectWholeRead(options, provider.requests.length - lostRequestCount)

	// expect each lost request closed under a step of its own, with its hold still in the committed amount
	const lostCalls = (await loadModelCalls(inspectionId)).filter((call) => call.isResponseLost)
	expect(lostCalls.every((call) => call.status === "failed" && call.costDollars === null)).toBe(true)
	const lostHoldCents = lostCalls.reduce((totalCents, call) => totalCents + (call.unbilledHoldCents ?? 0), 0)
	expect(lostHoldCents).toBeGreaterThan(0)
	expect(await loadCommittedCents(inspectionId)).toBeGreaterThanOrEqual(lostHoldCents)

	// count how often each file was sent
	const sentCounts: Record<string, number> = {}
	for (const request of provider.requests.filter((sentRequest) => sentRequest.kind === kind)) {
		sentCounts[request.file] = (sentCounts[request.file] ?? 0) + 1
	}
	return { lostCalls, sentCounts }
}

// skip the waits before a request is sent again and keep the short ones of the tests
function skipRetryWaits(): void {
	const { sleep } = Bun
	spyOn(Bun, "sleep").mockImplementation((waitMs) => sleep(Number(waitMs) > 1000 ? 0 : waitMs))
}

// hold the requests of one kind until eight are open, then lose the replies of the first ones
function loseOpenRequests(
	kind: FileRequestKind,
	lostRequestCount: number,
	loseReply: () => Response = () => new Response("", { status: 502 }),
): { beforeReply: BeforeReply } {
	const openRequests = keepRequestsOpen(kind)
	openRequests.untilAllOpen.then(openRequests.answerAll)
	let sentRequestCount = 0
	return {
		beforeReply: async (request) => {
			// leave the first request of the kind and every other kind alone
			const requestNumber = request.kind === kind ? ++sentRequestCount : 0
			await openRequests.beforeReply(request)
			const isLostRequest = requestNumber > 1 && requestNumber <= 1 + lostRequestCount
			return isLostRequest ? loseReply() : undefined
		},
	}
}

// store requests that lost their responses earlier in the same Inspection
async function seedLostCalls(inspectionId: string, lostCallCount: number): Promise<void> {
	const lostCalls = Array.from({ length: lostCallCount }, () => ({
		...pendingInspectionModelAttempt(inspectionId, "platform", 1),
		logicalCallId: `${inspectionId}:earlier`,
		status: "failed" as const,
		isResponseLost: true,
	}))
	await db
		.insert(inspectionModelCalls)
		.values(lostCalls.map((measurement) => ({ id: measurement.id, inspectionId, startedAt: new Date(), measurement })))
}

// count the requests that lost their responses
async function countLostCalls(inspectionId: string): Promise<number> {
	return (await loadModelCalls(inspectionId)).filter((call) => call.isResponseLost).length
}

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
