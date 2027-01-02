// a file that one Inspection has given up while another one reads the same repository, on a real database
import { expect } from "bun:test"
import { WORKER_SHUTDOWN_FAILURE_TYPE } from "@carlnotes/contracts/scanFailure"
import { db } from "@carlnotes/db"
import { inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { inspectionCallContext } from "@carlnotes/models/inspectionCallContext"
import type { InspectionFindingPassCheckpoint } from "@carlnotes/pipeline/inspections/inspectionCheckpoint"
import { seedInspectionRecoveryFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import { setUpInspectionRecoveryTests } from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import type { FileRequest } from "@carlnotes/pipeline/inspections/parallelFileTestFixtures"
import { and, eq, gt } from "drizzle-orm"
import {
	type BeforeReply,
	keepRequestsOpen,
	loadStoredCheckpoint,
	ORDER_FILE_COUNT,
	ORDER_FILES,
	seedSharedRead,
	startFindingActivity,
	stubSharedReadServices,
	testOnDatabase,
	toMessageResponse,
} from "./parallelFileReadTestFixtures"

setUpInspectionRecoveryTests()

// the file whose reads return no usable note
const UNUSABLE_FILE = "orders4"
const UNUSABLE_PATH = `src/${UNUSABLE_FILE}.ts`
const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000

testOnInspectionPair("read a file that an Inspection gave up while it still judges", async (inspectionPair) => {
	// hold the other reads of Performance, and its judgments until Quality has ended
	const openFileReads = keepRequestsOpen("fileRead")
	const qualityEnded = Promise.withResolvers<void>()
	const beforePerformanceReply: BeforeReply = async (request) => {
		if (request.kind === "judgment") {
			await qualityEnded.promise
		}
		return openFileReads.beforeReply(request)
	}

	// send every request to the provider's stand-in
	const sentRequests = stubInspectionPair({ inspectionPair, beforePerformanceReply })

	// expect Performance to keep the file while its other requests are open
	const performanceAttempt = startFindingActivity(inspectionPair.performanceId)
	await openFileReads.untilAllOpen
	const qualityAttempt = startFindingActivity(inspectionPair.qualityId)
	expect(await isFileClaimed(await loadGivenUpDigest(inspectionPair))).toBe(true)
	openFileReads.answerAll()

	// expect Quality to read just that file before Performance has a verdict
	expect(await qualityAttempt.passEnding).toBe("finished")
	expect(listFileReads(sentRequests, inspectionPair.qualityId)).toEqual([UNUSABLE_FILE])
	expect((await inspectionPair.loadQualityPass()).coveredPaths).toHaveLength(ORDER_FILE_COUNT)

	// expect Performance to end with the ordinary finder's read of the file
	qualityEnded.resolve()
	expect(await performanceAttempt.passEnding).toBe("finished")
	expect((await inspectionPair.loadPerformancePass()).coveredPaths).toHaveLength(ORDER_FILE_COUNT)
})

testOnInspectionPair("go on after a restart without waiting for the file's new reader", async (inspectionPair) => {
	// hold the judgments of Performance, and the read of Quality until Performance has ended
	const openJudgments = keepRequestsOpen("judgment")
	const qualityReadSent = Promise.withResolvers<void>()
	const performanceEnded = Promise.withResolvers<void>()
	const beforeQualityReply = async (): Promise<undefined> => {
		qualityReadSent.resolve()
		await performanceEnded.promise
	}

	// let Quality take the file over
	const sentRequests = stubInspectionPair({
		inspectionPair,
		beforePerformanceReply: openJudgments.beforeReply,
		beforeQualityReply,
	})
	const performanceAttempt = startFindingActivity(inspectionPair.performanceId)
	await openJudgments.untilAllOpen
	const qualityAttempt = startFindingActivity(inspectionPair.qualityId)
	await qualityReadSent.promise

	// restart Performance in the middle of its judgments, and expect it to read nothing again
	const performanceFileReads = listFileReads(sentRequests, inspectionPair.performanceId)
	await interruptWorker(performanceAttempt)
	expect(await startFindingActivity(inspectionPair.performanceId).passEnding).toBe("finished")
	expect(listFileReads(sentRequests, inspectionPair.performanceId)).toEqual(performanceFileReads)

	// expect the new reader to keep its claim and save its note
	performanceEnded.resolve()
	expect(await qualityAttempt.passEnding).toBe("finished")
	expect(listFileReads(sentRequests, inspectionPair.qualityId)).toEqual([UNUSABLE_FILE])
	expect((await inspectionPair.loadQualityPass()).coveredPaths).toHaveLength(ORDER_FILE_COUNT)
})

testOnInspectionPair("release a file that the version before kept until its time limit", async (inspectionPair) => {
	// hold the judgments of Performance
	const openJudgments = keepRequestsOpen("judgment")
	const qualityEnded = Promise.withResolvers<void>()
	let isRestarted = false
	// hold the ones after its restart until Quality has ended
	const beforePerformanceReply = async (request: FileRequest): Promise<undefined> => {
		await openJudgments.beforeReply(request)
		if (isRestarted) {
			await qualityEnded.promise
		}
	}
	const sentRequests = stubInspectionPair({ inspectionPair, beforePerformanceReply })

	// stop its worker and claim the file for eight hours, as the version before does
	const performanceAttempt = startFindingActivity(inspectionPair.performanceId)
	await openJudgments.untilAllOpen
	const performanceFileReads = listFileReads(sentRequests, inspectionPair.performanceId)
	await interruptWorker(performanceAttempt)
	await db
		.update(inspectionFileNotes)
		.set({ deadline: new Date(Date.now() + EIGHT_HOURS_MS) })
		.where(eq(inspectionFileNotes.inputDigest, await loadGivenUpDigest(inspectionPair)))

	// expect the restart to release the file for Quality
	isRestarted = true
	const qualityAttempt = startFindingActivity(inspectionPair.qualityId)
	const restartedAttempt = startFindingActivity(inspectionPair.performanceId)
	expect(await qualityAttempt.passEnding).toBe("finished")
	expect(listFileReads(sentRequests, inspectionPair.qualityId)).toEqual([UNUSABLE_FILE])

	// expect no second read from Performance
	qualityEnded.resolve()
	expect(await restartedAttempt.passEnding).toBe("finished")
	expect(listFileReads(sentRequests, inspectionPair.performanceId)).toEqual(performanceFileReads)
})

for (const [ending, isFinderReadingFile] of [
	["finished", true],
	["partial", false],
] as const) {
	const finderResult = isFinderReadingFile ? "reads" : "cannot read"
	testOnInspectionPair(
		`end both as ${ending} if the ordinary finder ${finderResult} a file without a note`,
		async (inspectionPair) => {
			// return no usable note of the file to either Inspection
			const sentRequests = stubInspectionPair({
				inspectionPair,
				beforeQualityReply: toUnusableReply,
				isFinderReadingFile,
			})
			const inspectionIds = [inspectionPair.performanceId, inspectionPair.qualityId]
			const passEndings = inspectionIds.map((inspectionId) => startFindingActivity(inspectionId).passEnding)
			expect(await Promise.all(passEndings)).toEqual([ending, ending])

			// expect two reads of the file from each Inspection, and one read of every other file
			for (const inspectionId of inspectionIds) {
				const unusableFileReads = listFileReads(sentRequests, inspectionId).filter((file) => file === UNUSABLE_FILE)
				expect(unusableFileReads).toHaveLength(2)
			}
			expect(sentRequests.filter((request) => request.kind === "fileRead")).toHaveLength(ORDER_FILE_COUNT + 3)

			// expect both reports to say whether the file was read
			for (const { coveredPaths, unfinishedSubjects } of [
				await inspectionPair.loadPerformancePass(),
				await inspectionPair.loadQualityPass(),
			]) {
				expect(coveredPaths?.includes(UNUSABLE_PATH)).toBe(isFinderReadingFile)
				expect(!!unfinishedSubjects?.length).toBe(!isFinderReadingFile)
			}
		},
	)
}

type InspectionPair = {
	performanceId: string
	qualityId: string
	loadPerformancePass: () => Promise<InspectionFindingPassCheckpoint>
	loadQualityPass: () => Promise<InspectionFindingPassCheckpoint>
}

// run a test on a Performance and a Quality Inspection of one owner's repository
function testOnInspectionPair(testName: string, runTest: (inspectionPair: InspectionPair) => Promise<void>): void {
	testOnDatabase(testName, async (performanceOptions) => {
		const qualityOptions = await seedInspectionRecoveryFixture("quality", performanceOptions.charge.billedUserId)
		await seedSharedRead(performanceOptions, ORDER_FILES)
		await seedSharedRead(qualityOptions, ORDER_FILES)
		await runTest({
			performanceId: performanceOptions.charge.inspectionId,
			qualityId: qualityOptions.charge.inspectionId,
			loadPerformancePass: async () => (await loadStoredCheckpoint(performanceOptions)).pass,
			loadQualityPass: async () => (await loadStoredCheckpoint(qualityOptions)).pass,
		})
	})
}

type SentRequest = FileRequest & { inspectionId?: string }
type StubInspectionPairOptions = {
	inspectionPair: InspectionPair
	beforePerformanceReply?: BeforeReply
	beforeQualityReply?: BeforeReply
	isFinderReadingFile?: boolean
}

// answer both Inspections and keep the sender of each request. Performance never gets a usable note of the file
function stubInspectionPair({
	inspectionPair,
	beforePerformanceReply,
	beforeQualityReply,
	isFinderReadingFile = true,
}: StubInspectionPairOptions): SentRequest[] {
	const sentRequests: SentRequest[] = []
	stubSharedReadServices(ORDER_FILES, async (request) => {
		const inspectionId = inspectionCallContext.getStore()?.inspectionId
		sentRequests.push({ ...request, inspectionId })
		// tell the ordinary finder's turns from the architecture read by their tools
		if (request.kind === "other") {
			return request.body.tools && isFinderReadingFile ? toFinderReply(request) : undefined
		}
		// let the test hold or replace the sender's reply
		return inspectionId === inspectionPair.performanceId
			? (toUnusableReply(request) ?? (await beforePerformanceReply?.(request)))
			: await beforeQualityReply?.(request)
	})
	return sentRequests
}

// answer a read of the file without a note, and leave every other request alone
function toUnusableReply({ kind, file }: FileRequest): Response | undefined {
	return kind === "fileRead" && file === UNUSABLE_FILE ? toMessageResponse("[]") : undefined
}

// read the file on a subject's first turn and end the subject on its second
function toFinderReply({ body }: FileRequest): Response {
	const hasReadFile = JSON.stringify(body.messages).includes("tool_result")
	const readCall = { type: "tool_use", id: crypto.randomUUID(), name: "readFile", input: { path: UNUSABLE_PATH } }
	return toMessageResponse(hasReadFile ? '{"riskPlaces":[]}' : [readCall])
}

function listFileReads(sentRequests: SentRequest[], inspectionId: string): string[] {
	return sentRequests
		.filter((request) => request.kind === "fileRead" && request.inspectionId === inspectionId)
		.map((request) => request.file)
}

async function interruptWorker(activityAttempt: ReturnType<typeof startFindingActivity>): Promise<void> {
	activityAttempt.endShutdownGrace()
	await expect(activityAttempt.passEnding).rejects.toMatchObject({ type: WORKER_SHUTDOWN_FAILURE_TYPE })
}

// return the digest of the only file that Performance could not read
async function loadGivenUpDigest({ loadPerformancePass }: InspectionPair): Promise<string> {
	const { fileFailures } = await loadPerformancePass()
	const [givenUpDigest = "", ...otherDigests] = Object.keys(fileFailures ?? {})
	expect(otherDigests).toEqual([])
	return givenUpDigest
}

async function isFileClaimed(inputDigest: string): Promise<boolean> {
	const claimedNoteFilter = and(
		eq(inspectionFileNotes.inputDigest, inputDigest),
		gt(inspectionFileNotes.deadline, new Date()),
	)
	return !!(await db.$count(inspectionFileNotes, claimedNoteFilter))
}
