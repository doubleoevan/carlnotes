// the shared file read with several requests in flight, on a real database: its limits, its endings and two kinds on one
// repository
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { inspections } from "@carlnotes/db/schema/inspections"
import {
	loadCommittedCents,
	seedInspectionRecoveryFixture,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { MAX_PARALLEL_FILE_REQUESTS } from "@carlnotes/pipeline/inspections/parallelFileRequests"
import { eq } from "drizzle-orm"
import {
	countLeadVerdicts,
	countSavedFileNotes,
	expectPaidOnce,
	keepRequestsOpen,
	loadInspectionCost,
	OPEN_REQUEST_KINDS,
	ORDER_FILE_COUNT,
	ORDER_FILES,
	REPLY_DOLLARS,
	seedSharedRead,
	startFindingActivity,
	stubSharedReadServices,
	testOnDatabase,
} from "./parallelFileReadTestFixtures"

setUpInspectionRecoveryTests()

// the first nine judgments settle seven files and leave two for a tool session
const ONE_JUDGMENT_FILE_COUNT = 7
testOnDatabase("send the first read and the first judgment alone, then keep eight in flight", async (options) => {
	const { inspectionId } = options.charge
	await seedSharedRead(options, ORDER_FILES)
	// hold the requests of both kinds
	const openReads = keepRequestsOpen("fileRead")
	const openJudgments = keepRequestsOpen("judgment")
	const provider = stubSharedReadServices(ORDER_FILES, async (request) => {
		await openReads.beforeReply(request)
		await openJudgments.beforeReply(request)
		return undefined
	})
	const activityAttempt = startFindingActivity(inspectionId)

	// expect no ninth request beside the eight, for the reads and for the judgments
	for (const { kind, untilAllOpen, answerAll, countSentBesideFirstRequest } of [openReads, openJudgments]) {
		await untilAllOpen
		await Bun.sleep(100)
		expect(countSentBesideFirstRequest()).toBe(0)
		expect(provider.requests.filter((request) => request.kind === kind)).toHaveLength(9)
		answerAll()
	}
	// expect eight at most over the whole run
	expect(await activityAttempt.passEnding).toBe("finished")
	expect(provider.mostOpenRequests()).toBe(MAX_PARALLEL_FILE_REQUESTS)

	// expect every file read and judged, and every request paid once
	await expectPaidOnce(inspectionId, provider.requests)
	expect(await countSavedFileNotes(inspectionId)).toBe(ORDER_FILE_COUNT)
	expect(await countLeadVerdicts(options)).toBe(ORDER_FILE_COUNT)
})

for (const kind of OPEN_REQUEST_KINDS) {
	for (const reason of ["the owner's Stop", "the time limit"] as const) {
		testOnDatabase(`save every open ${kind} and send no other after ${reason}`, async (options) => {
			const { inspectionId } = options.charge
			await seedSharedRead(options, ORDER_FILES)
			// wait until eight requests are open
			const openRequests = keepRequestsOpen(kind)
			const provider = stubSharedReadServices(ORDER_FILES, openRequests.beforeReply)
			const activityAttempt = startFindingActivity(inspectionId)
			await openRequests.untilAllOpen

			// end the pass while they wait
			const sentRequestCount = provider.requests.length
			if (reason === "the owner's Stop") {
				await db.update(inspections).set({ stopRequestedAt: new Date() }).where(eq(inspections.id, inspectionId))
			} else {
				const readRealTime = Date.now
				spyOn(Date, "now").mockImplementation(() => readRealTime() + 17 * 60 * 60 * 1000)
			}

			// let the open requests answer
			openRequests.answerAll()
			expect(await activityAttempt.passEnding).toBe("partial")

			// expect nine answers of this kind and nothing after them
			expect(provider.requests).toHaveLength(sentRequestCount)
			await expectPaidOnce(inspectionId, provider.requests)
			expect(await countSavedFileNotes(inspectionId)).toBe(kind === "fileRead" ? 9 : ORDER_FILE_COUNT)
			expect(await countLeadVerdicts(options)).toBe(kind === "fileRead" ? 0 : ONE_JUDGMENT_FILE_COUNT)
		})
	}
}

testOnDatabase("send one request at a time if the authorized limit has no room for eight", async (options) => {
	const { inspectionId } = options.charge
	await seedSharedRead(options, ORDER_FILES, 330)
	// read the committed amount while each request is open
	const committedCentsReadings: number[] = []
	const provider = stubSharedReadServices(ORDER_FILES, async () => {
		committedCentsReadings.push(await loadCommittedCents(inspectionId))
		return undefined
	})
	expect(await startFindingActivity(inspectionId).passEnding).toBe("finished")

	// expect the whole result inside the limit
	expect(Math.max(...committedCentsReadings)).toBeLessThanOrEqual(330)
	await expectPaidOnce(inspectionId, provider.requests)
	expect(await countLeadVerdicts(options)).toBe(ORDER_FILE_COUNT)
})

testOnDatabase("end at the authorized limit with every open answer saved", async (options) => {
	const { inspectionId } = options.charge
	// leave room for one hold and a few answers
	await seedSharedRead(options, ORDER_FILES, 110)
	const provider = stubSharedReadServices(ORDER_FILES)
	expect(await startFindingActivity(inspectionId).passEnding).toBe("stoppedAtBudget")

	// expect some files read, some left and nothing above the limit
	const fileReadCount = provider.requests.filter((request) => request.kind === "fileRead").length
	expect(fileReadCount).toBeGreaterThan(1)
	expect(fileReadCount).toBeLessThan(ORDER_FILE_COUNT)
	expect(await countSavedFileNotes(inspectionId)).toBe(fileReadCount)
	expect(await loadCommittedCents(inspectionId)).toBeLessThanOrEqual(110)
	await expectPaidOnce(inspectionId, provider.requests)
})

testOnDatabase("read each file once for two kinds that run at the same time", async (options) => {
	// start both kinds of one owner's repository
	const qualityOptions = await seedInspectionRecoveryFixture("quality", options.charge.billedUserId)
	const inspectionIds = [options.charge.inspectionId, qualityOptions.charge.inspectionId]
	await seedSharedRead(options, ORDER_FILES)
	await seedSharedRead(qualityOptions, ORDER_FILES)
	const provider = stubSharedReadServices(ORDER_FILES)

	// expect neither to block the other
	const passEndings = await Promise.all(
		inspectionIds.map((inspectionId) => startFindingActivity(inspectionId).passEnding),
	)
	expect(passEndings).toEqual(["finished", "finished"])

	// expect one paid read for each file, whichever kind sent it
	expect(provider.requests.filter((request) => request.kind === "fileRead")).toHaveLength(ORDER_FILE_COUNT)
	const inspectionCosts = await Promise.all(inspectionIds.map(loadInspectionCost))
	expect(inspectionCosts.reduce((total, cost) => total + cost, 0)).toBeCloseTo(
		provider.requests.length * REPLY_DOLLARS,
		5,
	)
})

testOnDatabase("read what a stopped kind left for the kind that waits beside it", async (options) => {
	const qualityOptions = await seedInspectionRecoveryFixture("quality", options.charge.billedUserId)
	await seedSharedRead(options, ORDER_FILES)
	await seedSharedRead(qualityOptions, ORDER_FILES)
	// start the second kind while the first one holds every claim
	const openRequests = keepRequestsOpen("fileRead")
	const provider = stubSharedReadServices(ORDER_FILES, openRequests.beforeReply)
	const performanceAttempt = startFindingActivity(options.charge.inspectionId)
	await openRequests.untilAllOpen
	const qualityAttempt = startFindingActivity(qualityOptions.charge.inspectionId)

	// stop the first kind
	const { inspectionId } = options.charge
	await db.update(inspections).set({ stopRequestedAt: new Date() }).where(eq(inspections.id, inspectionId))
	openRequests.answerAll()
	expect(await performanceAttempt.passEnding).toBe("partial")

	// close its report as the workflow does, and expect the other kind to read only what is missing
	await db.update(inspections).set({ status: "succeeded" }).where(eq(inspections.id, inspectionId))
	expect(await qualityAttempt.passEnding).toBe("finished")
	expect(provider.requests.filter((request) => request.kind === "fileRead")).toHaveLength(ORDER_FILE_COUNT)
})
