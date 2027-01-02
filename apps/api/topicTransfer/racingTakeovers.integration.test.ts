// a takeover that meets another request at the same moment or stops midway, on a disposable database
// the other request is a second press, the start of an Inspection, a deletion or another offer
import { expect, spyOn } from "bun:test"
import { type DbTransaction, db } from "@carlnotes/db"
import * as inspectionBillingPin from "@carlnotes/db/inspectionBillingPin"
import * as inspectionRetention from "@carlnotes/db/inspectionRetention"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as store from "@carlnotes/db/store"
import * as dispatchInspection from "@carlnotes/pipeline/inspections/dispatchInspection"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { startInspection } from "@carlnotes/pipeline/inspections/startInspection"
import { deleteTopicWithDeferredCleanup } from "@carlnotes/pipeline/topicDeletion"
import * as analytics from "@carlnotes/server/analytics"
import { and, eq, inArray } from "drizzle-orm"
import { acceptTransferOffer } from "./acceptTransferOffer"
import { pauseFirstCall, sendRequestDuringTakeover, waitForLockedRequest } from "./pausedTakeoverTestFixtures"
import { dumpRowsWithIds, loadInspectionId, toChangedTableNames, withTopicHistory } from "./topicHistoryTestFixtures"
import {
	type OfferedRepositoryFixture,
	offerInspections,
	seedFileNotes,
	sendOfferAnswer,
	withOfferedRepository,
} from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the methods of a transaction that write
const WRITE_METHODS = new Set<PropertyKey>(["insert", "update", "delete"])

// start a scheduled Inspection without a workflow
function startScheduledInspection(topicId: string): ReturnType<typeof startInspection> {
	spyOn(dispatchInspection, "reserveAndStartInspection").mockImplementation(async ({ inspectionId }) => ({
		status: "started",
		inspectionId,
	}))
	return startInspection({ topicId, trigger: "scheduled", startedByUserId: null })
}

// the billed users of a Topic's running Inspections
async function loadRunningInspectionBilledUserIds(topicId: string): Promise<string[]> {
	const runningInspectionRows = await db
		.select({ billedUserId: inspections.billedUserId })
		.from(inspections)
		.where(and(eq(inspections.topicId, topicId), eq(inspections.status, "running")))
	return runningInspectionRows.map(({ billedUserId }) => billedUserId)
}

// offer Performance to a new person. both people can pay for an Inspection
async function offerPerformanceInspection(
	offeredRepository: OfferedRepositoryFixture,
): Promise<{ offerToken: string; nextOwnerId: string; topicId: string }> {
	const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
	const nextOwnerId = await addUser({ plan: "enterprise" })
	await db.update(users).set({ plan: "enterprise" }).where(eq(users.id, senderUserId))
	const offerToken = await offerInspections(offeredRepository, {
		recipient: { userId: nextOwnerId },
		inspectionKinds: ["performance"],
	})
	return { offerToken, nextOwnerId, topicId: topicIdByInspectionKind.performance }
}

isolatedDatabaseTest("two presses at once move the inspection once, and both open it", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, sentEmails } = offeredRepository
		const { offerToken, nextOwnerId, topicId } = await offerPerformanceInspection(offeredRepository)
		await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 3 })
		const trackEvent = spyOn(analytics, "trackEvent")

		// accept twice at once, and once more after that
		const acceptOffer = (): ReturnType<typeof sendOfferAnswer> =>
			sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
		const acceptOfferResponses = [...(await Promise.all([acceptOffer(), acceptOffer()])), await acceptOffer()]
		for (const acceptOfferResponse of acceptOfferResponses) {
			expect(acceptOfferResponse).toMatchObject({ status: 200, body: { topics: [{ topicId }] } })
		}

		// one change of owner, one event and one email to the former owner, after the offer's email
		const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
		expect(topicRow).toMatchObject({ ownerId: nextOwnerId, scheduleVersion: 1 })
		const transferAcceptedEvents = trackEvent.mock.calls.filter(
			([eventName]) => eventName === "topic_transfer_accepted",
		)
		expect(transferAcceptedEvents).toEqual([
			["topic_transfer_accepted", nextOwnerId, expect.objectContaining({ inspectionCount: 1 })],
		])
		expect(sentEmails).toHaveLength(2)
	})
})

isolatedDatabaseTest(
	"an inspection that starts first keeps its owner, and the takeover is refused until the inspection ends",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId } = offeredRepository
			const { offerToken, nextOwnerId, topicId } = await offerPerformanceInspection(offeredRepository)

			// pause the start while it has the repository locked, and take the Inspection over meanwhile
			const { loadInspectionBillingPin } = inspectionBillingPin
			const pausedInspectionStart = pauseFirstCall(
				(pausedFunction) => spyOn(inspectionBillingPin, "loadInspectionBillingPin").mockImplementation(pausedFunction),
				loadInspectionBillingPin,
			)
			const startInspectionResult = startScheduledInspection(topicId)
			await pausedInspectionStart.firstCallStarted
			const acceptOfferRequest = sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
			await waitForLockedRequest().finally(pausedInspectionStart.resumeFirstCall)

			// the Inspection bills the sender, who still owns the Topic
			expect(await startInspectionResult).toMatchObject({ status: "started" })
			expect(await acceptOfferRequest).toEqual({ status: 409, body: { refusal: "inspectionRunning" } })
			expect(await loadRunningInspectionBilledUserIds(topicId)).toEqual([senderUserId])
			const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
			expect(topicRow?.ownerId).toBe(senderUserId)

			// the same offer works once the Inspection has ended
			await db.update(inspections).set({ status: "failed" }).where(eq(inspections.topicId, topicId))
			expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
				status: 200,
			})
		})
	},
)

isolatedDatabaseTest("an inspection that starts during a takeover bills nobody", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { offerToken, nextOwnerId, topicId } = await offerPerformanceInspection(offeredRepository)

		// the start read the sender as the owner before the takeover, so the start is refused
		const startInspectionResult = await sendRequestDuringTakeover({
			offerToken,
			nextOwnerId,
			sendRequest: () => startScheduledInspection(topicId),
		})
		expect(startInspectionResult).toEqual({ status: "refused", refusal: "repositoryPaused" })
		expect(await loadRunningInspectionBilledUserIds(topicId)).toEqual([])
	})
})

isolatedDatabaseTest(
	"a scheduled start that the sweep chose before a takeover starts nothing for the new owner",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			// the new owner could pay for the Inspection, but its schedule is paused until the new owner starts it
			const { offerToken, nextOwnerId, topicId } = await offerPerformanceInspection(offeredRepository)
			expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
				status: 200,
			})
			expect(await startScheduledInspection(topicId)).toEqual({ status: "refused", refusal: "repositoryPaused" })
			expect(await loadRunningInspectionBilledUserIds(topicId)).toEqual([])

			// without the pause the same start goes through
			await db.update(topics).set({ schedulePausedAt: null }).where(eq(topics.id, topicId))
			expect(await startScheduledInspection(topicId)).toMatchObject({ status: "started" })
			expect(await loadRunningInspectionBilledUserIds(topicId)).toEqual([nextOwnerId])
		})
	},
)

isolatedDatabaseTest("a deletion that starts first leaves nothing to take over", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId } = offeredRepository
		const { offerToken, nextOwnerId, topicId } = await offerPerformanceInspection(offeredRepository)
		const [topic] = await db.select().from(topics).where(eq(topics.id, topicId))
		if (!topic) {
			throw new Error("The offered Topic is missing")
		}

		// hold the deletion while it has the Topic locked, and take the Inspection over meanwhile
		const { clearTopicInspectionContent } = inspectionRetention
		const pausedDeletion = pauseFirstCall(
			(pausedFunction) => spyOn(inspectionRetention, "clearTopicInspectionContent").mockImplementation(pausedFunction),
			clearTopicInspectionContent,
		)
		spyOn(store, "listStoredObjectKeys").mockResolvedValue([])
		const transactionSpy = spyOn(db, "transaction")
		const deletedTopicCleanup = deleteTopicWithDeferredCleanup({
			topic,
			actingUserId: senderUserId,
			analyticsProperties: {},
		})
		await pausedDeletion.firstCallStarted
		const acceptRequest = sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
		await waitForLockedRequest().finally(pausedDeletion.resumeFirstCall)

		// the deletion takes the offer along, and Postgres had to end none of the two transactions
		expect(await deletedTopicCleanup).toMatchObject({ topic: { ownerId: senderUserId } })
		expect(await acceptRequest).toEqual({ status: 410, body: { refusal: "ended" } })
		expect(transactionSpy).toHaveBeenCalledTimes(2)
		expect(await db.select().from(topics).where(eq(topics.id, topicId))).toEqual([])
	})
})

isolatedDatabaseTest(
	"a takeover that Postgres ends because of another write goes through with its next try",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { offerToken, nextOwnerId, topicId } = await offerPerformanceInspection(offeredRepository)
			spyOn(db, "transaction").mockImplementationOnce(async () => {
				throw Object.assign(new Error("deadlock detected"), { code: "40P01" })
			})
			expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
				status: 200,
				body: { topics: [{ topicId }] },
			})
		})
	},
)

isolatedDatabaseTest("two offers of the same repository at the same moment move one inspection", async () => {
	await withOfferedRepository(async (firstOfferedRepository) => {
		await withOfferedRepository(async (secondOfferedRepository) => {
			// offer the same person two admins' Performance Inspections of one repository
			const nextOwnerId = await firstOfferedRepository.addUser()
			const offerOptions = { recipient: { userId: nextOwnerId }, inspectionKinds: ["performance" as const] }
			const offerTokens = [
				await offerInspections(firstOfferedRepository, offerOptions),
				await offerInspections(secondOfferedRepository, offerOptions),
			]
			const acceptOfferResponses = await Promise.all(
				offerTokens.map((offerToken) => sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })),
			)

			// the later takeover names the Inspection that the recipient has now
			const movedTopic = acceptOfferResponses.find(({ status }) => status === 200)?.body.topics?.[0]
			expect(movedTopic).toBeDefined()
			expect(acceptOfferResponses.find(({ status }) => status !== 200)).toEqual({
				status: 409,
				body: { refusal: "alreadyInspected", existingTopic: movedTopic },
			})
		})
	})
})

isolatedDatabaseTest(
	"a takeover that stops at any of its writes changes nothing, and the next press finishes it",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const { performance: performanceTopicId, security: securityTopicId } = topicIdByInspectionKind
			const [performanceInspectionId, securityInspectionId] = [
				await loadInspectionId(performanceTopicId),
				await loadInspectionId(securityTopicId),
			]
			await withTopicHistory(
				{ topicId: performanceTopicId, inspectionId: performanceInspectionId, ownerId: senderUserId, addUser },
				async () => {
					const nextOwnerId = await addUser()
					await seedFileNotes({ ownerId: senderUserId, topicIds: [performanceTopicId, securityTopicId], fileCount: 2 })
					const offerToken = await offerInspections(offeredRepository, {
						recipient: { userId: nextOwnerId },
						inspectionKinds: ["performance", "security"],
					})

					// stop at the first write, at the second, and so on until no write is left
					const rowIds = [
						performanceTopicId,
						securityTopicId,
						performanceInspectionId,
						securityInspectionId,
						senderUserId,
						nextOwnerId,
					]
					const rowsBeforeChange = await dumpRowsWithIds(rowIds)
					const changedTableNames = new Set<string>()
					const stopAtWrite = stopTransactionsAtWrite()
					let stoppedTakeoverCount = 0
					for (; stoppedTakeoverCount < 200; stoppedTakeoverCount += 1) {
						stopAtWrite(stoppedTakeoverCount + 1)
						const acceptTransferOfferResult = await acceptTransferOffer({
							offerToken,
							userId: nextOwnerId,
							analyticsProperties: {} as never,
						}).catch((error: Error) => error.message)
						if (typeof acceptTransferOfferResult !== "string") {
							expect(acceptTransferOfferResult).toMatchObject({
								topics: [{ topicId: performanceTopicId }, { topicId: securityTopicId }],
							})
							break
						}

						// only copies of file notes can stay, and nobody reads them before the Topics change their owner
						expect(acceptTransferOfferResult).toBe("The test stopped this write")
						for (const changedTableName of toChangedTableNames({
							rowsBeforeChange,
							rowsAfterChange: await dumpRowsWithIds(rowIds),
						})) {
							changedTableNames.add(changedTableName)
						}
					}
					expect([...changedTableNames].toSorted()).toEqual(["inspection_file_note_sources", "inspection_file_notes"])
					expect(stoppedTakeoverCount).toBeGreaterThan(20)

					// the recipient owns both Topics now
					const topicRows = await db
						.select({ ownerId: topics.ownerId })
						.from(topics)
						.where(inArray(topics.id, [performanceTopicId, securityTopicId]))
					expect(topicRows).toEqual([{ ownerId: nextOwnerId }, { ownerId: nextOwnerId }])
				},
			)
		})
	},
	60_000,
)

// make every transaction throw an error at the given write, counted over all transactions since the last call
function stopTransactionsAtWrite(): (writeNumber: number) => void {
	let remainingWriteCount = Number.POSITIVE_INFINITY
	const runTransaction = db.transaction.bind(db)
	const toWriteCountingTransaction = (transaction: DbTransaction): DbTransaction =>
		new Proxy(transaction, {
			get: (originalTransaction, propertyKey) => {
				// count a write before it happens
				if (WRITE_METHODS.has(propertyKey)) {
					remainingWriteCount -= 1
					if (remainingWriteCount === 0) {
						throw new Error("The test stopped this write")
					}
				}

				// drizzle reads its own fields through the transaction itself
				const propertyValue = Reflect.get(originalTransaction, propertyKey)
				return typeof propertyValue === "function" ? propertyValue.bind(originalTransaction) : propertyValue
			},
		})
	spyOn(db, "transaction").mockImplementation((transactionCallback, transactionOptions) =>
		runTransaction((transaction) => transactionCallback(toWriteCountingTransaction(transaction)), transactionOptions),
	)
	return (writeNumber) => {
		remainingWriteCount = writeNumber
	}
}
