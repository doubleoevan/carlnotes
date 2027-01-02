// the takeovers that change nothing, on a disposable database: every reason, and the refusal that the recipient gets
import { expect, spyOn } from "bun:test"
import type { InspectionKind } from "@carlnotes/contracts/enums"
import { DAY_MS } from "@carlnotes/contracts/time"
import type { TransferAcceptRefusal } from "@carlnotes/contracts/topicTransfers"
import { db } from "@carlnotes/db"
import { inspectionSteps, inspections } from "@carlnotes/db/schema/inspections"
import { podcastEpisodes, topicVideos } from "@carlnotes/db/schema/podcast"
import { topics } from "@carlnotes/db/schema/topics"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { userBlocks } from "@carlnotes/db/schema/userBlocks"
import { users } from "@carlnotes/db/schema/users"
import * as objectStore from "@carlnotes/db/store"
import { seedInspectionRecoveryFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { changeTopicOwner } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq } from "drizzle-orm"
import { dumpRowsWithIds, loadInspectionId, toChangedTableNames } from "./topicHistoryTestFixtures"
import {
	type OfferedRepositoryFixture,
	offerInspections,
	seedFileNotes,
	sendOfferAnswer,
	stubGitHubRepositoryReader,
	withOfferedRepository,
} from "./topicTransferTestFixtures"
import { endTransferOffer } from "./transferOfferRows"
import { transferPageRoute } from "./transferPageRoute"

setUpInspectionRecoveryTests()

// each reason why nothing changes: what happens after the offer, and the refusal that the recipient gets
type RefusedTakeoverCase = {
	caseTitle: string
	expectedRefusal: TransferAcceptRefusal
	prepareCase: (
		caseOptions: OfferedRepositoryFixture & {
			offerToken: string
			recipientUserId: string
			topicId: string
			inspectionId: string
		},
	) => Promise<unknown>
	// Performance and Code Quality unless a case names others
	offeredInspectionKinds?: InspectionKind[]
}
const REFUSED_TAKEOVER_CASES: RefusedTakeoverCase[] = [
	{
		caseTitle: "the offer was withdrawn",
		expectedRefusal: "ended",
		prepareCase: ({ offerToken }) => endTransferOffer({ offerToken, offerOutcome: "withdrawn" }),
	},
	{
		caseTitle: "the offer was declined",
		expectedRefusal: "ended",
		prepareCase: ({ offerToken, recipientUserId }) =>
			sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "decline" }),
	},
	{
		caseTitle: "the offer ran out",
		expectedRefusal: "ended",
		prepareCase: ({ offerToken }) =>
			db
				.update(topicTransferOffers)
				.set({ expiresAt: new Date(Date.now() - 1_000) })
				.where(eq(topicTransferOffers.token, offerToken)),
	},
	{
		caseTitle: "the only offered Topic was deleted",
		expectedRefusal: "ended",
		offeredInspectionKinds: ["performance"],
		prepareCase: ({ topicId }) => db.delete(topics).where(eq(topics.id, topicId)),
	},
	{
		caseTitle: "the Topic belongs to somebody else by now",
		expectedRefusal: "ended",
		prepareCase: async ({ topicId, addUser }) => changeTopicOwner({ topicId, ownerId: await addUser() }),
	},
	{
		caseTitle: "the sender's account closes",
		expectedRefusal: "accountUnavailable",
		prepareCase: ({ senderUserId }) =>
			db.update(users).set({ closingAt: new Date() }).where(eq(users.id, senderUserId)),
	},
	{
		caseTitle: "an admin has blocked the recipient",
		expectedRefusal: "accountUnavailable",
		prepareCase: ({ recipientUserId }) =>
			db.update(users).set({ adminBlockedAt: new Date() }).where(eq(users.id, recipientUserId)),
	},
	{
		caseTitle: "the recipient has blocked the sender",
		expectedRefusal: "accountUnavailable",
		prepareCase: ({ recipientUserId, senderUserId }) =>
			db.insert(userBlocks).values({ blockerUserId: recipientUserId, blockedUserId: senderUserId }),
	},
	{
		caseTitle: "the sender has blocked the recipient",
		expectedRefusal: "accountUnavailable",
		prepareCase: ({ recipientUserId, senderUserId }) =>
			db.insert(userBlocks).values({ blockerUserId: senderUserId, blockedUserId: recipientUserId }),
	},
	{
		caseTitle: "an inspection runs",
		expectedRefusal: "inspectionRunning",
		prepareCase: ({ inspectionId }) =>
			db.update(inspections).set({ status: "running", stage: "reading" }).where(eq(inspections.id, inspectionId)),
	},
	{
		caseTitle: "a new report waits for its podcast episode to be emailed",
		expectedRefusal: "inspectionRunning",
		prepareCase: ({ inspectionId }) =>
			db
				.update(inspections)
				.set({ emailState: "episode", findingsWrittenAt: new Date() })
				.where(eq(inspections.id, inspectionId)),
	},
	{
		caseTitle: "a new report waits for its film",
		expectedRefusal: "inspectionRunning",
		prepareCase: async ({ inspectionId, topicId }) => {
			await db.update(inspections).set({ findingsWrittenAt: new Date() }).where(eq(inspections.id, inspectionId))
			await db
				.insert(inspectionSteps)
				.values({ inspectionId, topicId, stepKey: "report-film-pending", revision: 1, payload: {} })
		},
	},
	{
		caseTitle: "a podcast episode is recorded again",
		expectedRefusal: "inspectionRunning",
		prepareCase: ({ topicId, senderUserId }) =>
			db
				.insert(podcastEpisodes)
				.values({ topicId, billedUserId: senderUserId, kind: "inspection", status: "recording" }),
	},
	{
		caseTitle: "a film is drawn again",
		expectedRefusal: "inspectionRunning",
		prepareCase: async ({ topicId, senderUserId }) => {
			const podcastEpisodeId = crypto.randomUUID()
			await db.insert(podcastEpisodes).values({
				id: podcastEpisodeId,
				topicId,
				billedUserId: senderUserId,
				kind: "inspection",
				status: "published",
			})
			await db.insert(topicVideos).values({ podcastEpisodeId, status: "rendering" })
		},
	},
	{
		caseTitle: "the repository is private and the recipient has not proven access to it",
		expectedRefusal: "repositoryUnavailable",
		prepareCase: async () => stubGitHubRepositoryReader("private"),
	},
	{
		caseTitle: "GitHub fails",
		expectedRefusal: "repositoryUnavailable",
		prepareCase: async () => stubGitHubRepositoryReader(new Error("GitHub is down")),
	},
]
for (const { caseTitle, expectedRefusal, prepareCase, offeredInspectionKinds } of REFUSED_TAKEOVER_CASES) {
	isolatedDatabaseTest(`nothing changes if ${caseTitle}`, async () => {
		await withOfferedRepository(async (offeredRepository) => {
			// the recipient, and the Inspection that the case changes
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const recipientUserId = await addUser()
			const topicId = topicIdByInspectionKind.performance
			const inspectionId = await loadInspectionId(topicId)
			await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 1 })

			// offer the Inspections, and let the case happen after that
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: recipientUserId },
				inspectionKinds: offeredInspectionKinds ?? ["performance", "quality"],
			})
			await prepareCase({ ...offeredRepository, offerToken, recipientUserId, topicId, inspectionId })

			// take the Inspections over, and compare the rows of both people and both Topics
			const rowIds = [topicId, topicIdByInspectionKind.quality, senderUserId, recipientUserId]
			const rowsBeforeChange = await dumpRowsWithIds(rowIds)
			const acceptOfferResponse = await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })

			// no offered Inspection moves, and no copy of a note is written
			expect(acceptOfferResponse.body).toEqual({ refusal: expectedRefusal })
			expect(acceptOfferResponse.status).toBeGreaterThanOrEqual(400)
			expect(toChangedTableNames({ rowsBeforeChange, rowsAfterChange: await dumpRowsWithIds(rowIds) })).toEqual([])
		})
	})
}

isolatedDatabaseTest("the other offered inspection can still be taken over after one was deleted", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind, addUser } = offeredRepository
		const recipientUserId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance", "quality"],
		})
		await db.delete(topics).where(eq(topics.id, topicIdByInspectionKind.performance))
		const acceptOfferResponse = await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })
		expect(acceptOfferResponse.body.topics?.map(({ topicId }) => topicId)).toEqual([topicIdByInspectionKind.quality])
	})
})

isolatedDatabaseTest("only the recipient can answer an offer, and a visitor has to sign in first", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const [recipientUserId, strangerId] = [await addUser(), await addUser()]
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})

		// neither a stranger nor the sender can take the Inspection over or decline the offer
		const rowIds = [topicIdByInspectionKind.performance, senderUserId, recipientUserId, strangerId]
		const rowsBeforeChange = await dumpRowsWithIds(rowIds)
		for (const userId of [strangerId, senderUserId]) {
			for (const offerAnswer of ["accept", "decline"] as const) {
				expect(await sendOfferAnswer({ offerToken, userId, offerAnswer })).toEqual({
					status: 403,
					body: { refusal: "notRecipient" },
				})
			}
		}
		for (const offerAnswer of ["accept", "decline"]) {
			const visitorAnswerResponse = await transferPageRoute.request(`/topic-transfers/${offerToken}/${offerAnswer}`, {
				method: "POST",
			})
			expect(visitorAnswerResponse.status).toBe(401)
		}
		expect(toChangedTableNames({ rowsBeforeChange, rowsAfterChange: await dumpRowsWithIds(rowIds) })).toEqual([])

		// the recipient declines once, and every later answer finds the offer ended
		expect(await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "decline" })).toMatchObject({
			status: 200,
		})
		for (const offerAnswer of ["accept", "decline"] as const) {
			expect(await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer })).toEqual({
				status: 410,
				body: { refusal: "ended" },
			})
		}
	})
})

isolatedDatabaseTest("a recipient who already has an inspection of the same kind gets that inspection", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const recipientUserId = await addUser()
		const { topicId: recipientTopicId } = await seedInspectionRecoveryFixture("quality", recipientUserId)
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance", "quality"],
		})

		// neither Inspection moves, although the recipient has only one of the two kinds
		const rowIds = [
			topicIdByInspectionKind.performance,
			topicIdByInspectionKind.quality,
			recipientTopicId,
			senderUserId,
			recipientUserId,
		]
		const rowsBeforeChange = await dumpRowsWithIds(rowIds)
		expect(await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })).toEqual({
			status: 409,
			body: {
				refusal: "alreadyInspected",
				existingTopic: { topicId: recipientTopicId, topicName: "Fixture", inspectionKind: "quality" },
			},
		})
		expect(toChangedTableNames({ rowsBeforeChange, rowsAfterChange: await dumpRowsWithIds(rowIds) })).toEqual([])
	})
})

isolatedDatabaseTest("a film that is missing for more than a day doesn't stop a takeover", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind, addUser } = offeredRepository
		const recipientUserId = await addUser()
		const topicId = topicIdByInspectionKind.performance
		const inspectionId = await loadInspectionId(topicId)
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})

		// store the film request of an old report.
		// the takeover deletes the request, because its payer no longer owns the Topic
		await db
			.update(inspections)
			.set({ findingsWrittenAt: new Date(Date.now() - 2 * DAY_MS), emailState: "report" })
			.where(eq(inspections.id, inspectionId))
		await db
			.insert(inspectionSteps)
			.values({ inspectionId, topicId, stepKey: "report-film-pending", revision: 1, payload: {} })

		// the Inspection moves, and nothing asks for the film anymore
		expect(await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })).toMatchObject({
			status: 200,
		})
		expect(await db.select().from(inspectionSteps).where(eq(inspectionSteps.topicId, topicId))).toEqual([])
	})
})

isolatedDatabaseTest("a recording and a film that are stuck for more than a day end with the takeover", async () => {
	spyOn(objectStore, "listStoredObjectKeys").mockResolvedValue([])
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const recipientUserId = await addUser()
		const topicId = topicIdByInspectionKind.performance
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})

		// store a recording and a film that nothing has changed for two days
		const updatedAt = new Date(Date.now() - 2 * DAY_MS)
		const [stuckEpisodeId, filmedEpisodeId] = [crypto.randomUUID(), crypto.randomUUID()]
		const sharedEpisodeFields = { topicId, billedUserId: senderUserId, kind: "inspection" as const }
		await db.insert(podcastEpisodes).values([
			{ id: stuckEpisodeId, ...sharedEpisodeFields, status: "recording", updatedAt },
			{ id: filmedEpisodeId, ...sharedEpisodeFields, status: "published" },
		])
		await db.insert(topicVideos).values({ podcastEpisodeId: filmedEpisodeId, status: "rendering", updatedAt })

		// the Inspection moves
		expect(await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })).toMatchObject({
			status: 200,
		})

		// read the podcast episodes and the film after the takeover
		const storedMedia = await db
			.select({ id: podcastEpisodes.id, episodeStatus: podcastEpisodes.status, filmStatus: topicVideos.status })
			.from(podcastEpisodes)
			.leftJoin(topicVideos, eq(topicVideos.podcastEpisodeId, podcastEpisodes.id))
			.where(eq(podcastEpisodes.topicId, topicId))

		// expect both as failed, so that no restart can bill the new owner
		expect(storedMedia).toHaveLength(2)
		expect(storedMedia).toContainEqual({ id: stuckEpisodeId, episodeStatus: "failed", filmStatus: null })
		expect(storedMedia).toContainEqual({ id: filmedEpisodeId, episodeStatus: "published", filmStatus: "failed" })
	})
})
