// the offers of an admin on a disposable database: which Inspections can be offered, to whom, until when and how often
import { expect, spyOn } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import {
	DAILY_TRANSFER_OFFER_LIMIT,
	type TopicTransferResponse,
	TRANSFER_OFFER_DAYS,
	type TransferOfferPayload,
} from "@carlnotes/contracts/topicTransfers"
import { db, isUniqueViolation } from "@carlnotes/db"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { inspections } from "@carlnotes/db/schema/inspections"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { userBlocks } from "@carlnotes/db/schema/userBlocks"
import { users } from "@carlnotes/db/schema/users"
import * as emailModule from "@carlnotes/emails/email"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import * as inspectionReportCardRead from "../inspection/inspectionReportCardRead"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { topicTransferRoute } from "./topicTransferRoute"
import {
	loadOfferRows,
	type OfferedRepositoryFixture,
	seedFinishedInspection,
	withOfferedRepository,
} from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// send an offer as the sender, and return the status with the body
async function sendOffer(
	{ senderUserId, topicIdByInspectionKind }: OfferedRepositoryFixture,
	offerPayload: Partial<TransferOfferPayload>,
): Promise<{ status: number; body: TopicTransferResponse & { refusal?: string } }> {
	const offerResponse = await toSignedInApp(topicTransferRoute, senderUserId).request(
		`/topics/${topicIdByInspectionKind.performance}/transfer`,
		toJsonRequest({
			topicIds: [topicIdByInspectionKind.performance],
			recipient: { email: "jo@example.com" },
			...offerPayload,
		}),
	)
	return { status: offerResponse.status, body: (await offerResponse.json()) as never }
}

// read the modal's state as the sender
async function readTopicTransfer({
	senderUserId,
	topicIdByInspectionKind,
}: OfferedRepositoryFixture): Promise<TopicTransferResponse> {
	const topicTransferResponse = await toSignedInApp(topicTransferRoute, senderUserId).request(
		`/topics/${topicIdByInspectionKind.performance}/transfer`,
	)
	return (await topicTransferResponse.json()) as TopicTransferResponse
}

// set how many days ago an Inspection's full read started
async function setFullReadAge(topicId: string, fullReadAgeDays: number): Promise<void> {
	await db
		.update(inspections)
		.set({ startedAt: new Date(Date.now() - fullReadAgeDays * DAY_MS) })
		.where(eq(inspections.topicId, topicId))
}

// how many days are left until an offer or a full read expires
function toDaysLeft(expiresAt: string | undefined): number {
	return (Date.parse(expiresAt ?? "") - Date.now()) / DAY_MS
}

isolatedDatabaseTest("one offer covers the picked inspections, and the others stay with the sender", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind, addUser, sentEmails } = offeredRepository
		const recipientUserId = await addUser()

		// expect all four Inspections in the order of their kinds, and no offer yet
		const topicTransferBeforeOffer = await readTopicTransfer(offeredRepository)
		expect(topicTransferBeforeOffer).toMatchObject({ repositoryName: "sample/fixture", openOffers: [] })
		expect(topicTransferBeforeOffer.offerableTopics.map((offerableTopic) => offerableTopic.topicId)).toEqual(
			Object.values(topicIdByInspectionKind),
		)

		// offer two Inspections to one account
		const {
			performance: performanceTopicId,
			quality: qualityTopicId,
			upgrades: upgradesTopicId,
			security: securityTopicId,
		} = topicIdByInspectionKind
		const sendOfferResponse = await sendOffer(offeredRepository, {
			topicIds: [securityTopicId, performanceTopicId],
			recipient: { userId: recipientUserId },
		})
		expect(sendOfferResponse.status).toBe(200)
		expect(sendOfferResponse.body.openOffers).toMatchObject([
			{
				offeredTopics: [{ topicId: performanceTopicId }, { topicId: securityTopicId }],
				recipient: { userId: recipientUserId },
			},
		])
		expect(sendOfferResponse.body.openOffers[0]?.recipientEmail).toBeNull()
		expect(sendOfferResponse.body.offerableTopics.map((offerableTopic) => offerableTopic.topicId)).toEqual([
			qualityTopicId,
			upgradesTopicId,
		])

		// expect one email, and one token for both Inspections
		expect(sentEmails).toHaveLength(1)
		const [[performanceOfferRow], [securityOfferRow]] = [
			await loadOfferRows(performanceTopicId),
			await loadOfferRows(securityTopicId),
		]
		expect(performanceOfferRow?.token).toStartWith("transfer-")
		expect(securityOfferRow?.token).toBe(performanceOfferRow?.token)

		// offer the other two Inspections to somebody else, and withdraw the first offer
		const laterOfferResponse = await sendOffer(offeredRepository, { topicIds: [qualityTopicId, upgradesTopicId] })
		expect(laterOfferResponse.body.openOffers).toHaveLength(2)
		const withdrawOfferResponse = await toSignedInApp(topicTransferRoute, offeredRepository.senderUserId).request(
			`/topics/${securityTopicId}/transfer`,
			{ method: "DELETE" },
		)
		const topicTransferAfterWithdrawal = (await withdrawOfferResponse.json()) as TopicTransferResponse
		expect(topicTransferAfterWithdrawal.openOffers).toMatchObject([
			{ recipient: null, recipientEmail: "jo@example.com" },
		])
		expect(topicTransferAfterWithdrawal.offerableTopics.map((offerableTopic) => offerableTopic.topicId)).toEqual([
			performanceTopicId,
			securityTopicId,
		])
		expect((await loadOfferRows(performanceTopicId))[0]).toMatchObject({ outcome: "withdrawn" })
	})
})

isolatedDatabaseTest("an offer ends after 30 days or with the oldest full read that still counts", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind } = offeredRepository
		await setFullReadAge(topicIdByInspectionKind.performance, 10)
		await setFullReadAge(topicIdByInspectionKind.quality, 80)
		await setFullReadAge(topicIdByInspectionKind.upgrades, 100)

		// expect the modal to say when each full read stops counting
		const { offerableTopics } = await readTopicTransfer(offeredRepository)
		const fullReadDaysLeftByTopicId = Object.fromEntries(
			offerableTopics.map((offerableTopic) => [
				offerableTopic.topicId,
				offerableTopic.fullReadExpiresAt ? Math.round(toDaysLeft(offerableTopic.fullReadExpiresAt)) : null,
			]),
		)
		expect(fullReadDaysLeftByTopicId).toEqual({
			[topicIdByInspectionKind.performance]: 80,
			[topicIdByInspectionKind.quality]: 10,
			[topicIdByInspectionKind.upgrades]: null,
			[topicIdByInspectionKind.security]: 89,
		})

		// a full read of 10 days ago and a full read that is already too old don't shorten the offer
		const longOfferResponse = await sendOffer(offeredRepository, {
			topicIds: [topicIdByInspectionKind.performance, topicIdByInspectionKind.upgrades],
		})
		expect(toDaysLeft(longOfferResponse.body.openOffers[0]?.offerExpiresAt)).toBeCloseTo(TRANSFER_OFFER_DAYS, 1)

		// the oldest full read among the picked Inspections ends an offer early
		const shortOfferResponse = await sendOffer(offeredRepository, {
			topicIds: [topicIdByInspectionKind.quality, topicIdByInspectionKind.security],
		})
		expect(toDaysLeft(shortOfferResponse.body.openOffers[1]?.offerExpiresAt)).toBeCloseTo(10, 1)
	})
})

isolatedDatabaseTest("a full read without its stored files counts as too old", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { performance: performanceTopicId } = offeredRepository.topicIdByInspectionKind
		await db
			.update(inspectionRepositories)
			.set({ readBaseline: null })
			.where(eq(inspectionRepositories.topicId, performanceTopicId))

		// the modal shows the Inspection without an end date for its full read
		const { offerableTopics } = await readTopicTransfer(offeredRepository)
		expect(offerableTopics[0]).toEqual({
			topicId: performanceTopicId,
			inspectionKind: "performance",
			fullReadExpiresAt: null,
			isKeptOpen: true,
		})
	})
})

isolatedDatabaseTest("an inspection without a finished report can't be offered", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { performance: performanceTopicId, quality: qualityTopicId } = offeredRepository.topicIdByInspectionKind
		await db.update(inspections).set({ status: "failed" }).where(eq(inspections.topicId, performanceTopicId))

		// the modal leaves out the Inspection, and the server refuses an offer that includes it
		const { offerableTopics } = await readTopicTransfer(offeredRepository)
		expect(offerableTopics.map((offerableTopic) => offerableTopic.topicId)).not.toContain(performanceTopicId)
		const sendOfferResponse = await sendOffer(offeredRepository, { topicIds: [performanceTopicId, qualityTopicId] })
		expect(sendOfferResponse).toMatchObject({ status: 409, body: { refusal: "changed" } })
		expect(await loadOfferRows(qualityTopicId)).toEqual([])
	})
})

isolatedDatabaseTest("an inspection of another owner or another repository can't be part of an offer", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		// an Inspection of another owner is refused
		const { performance: performanceTopicId, quality: qualityTopicId } = offeredRepository.topicIdByInspectionKind
		const otherOwnerId = await offeredRepository.addUser({ role: "admin" })
		const otherTopicId = await seedFinishedInspection("quality", otherOwnerId)
		const otherOwnerResult = await sendOffer(offeredRepository, { topicIds: [performanceTopicId, otherTopicId] })
		expect(otherOwnerResult).toMatchObject({ status: 409, body: { refusal: "changed" } })

		// the sender's own Inspection of another repository is refused as well
		await db
			.update(inspectionRepositories)
			.set({ githubRepositoryId: 43 })
			.where(eq(inspectionRepositories.topicId, qualityTopicId))

		// expect no email after either refusal
		const sendOfferResponse = await sendOffer(offeredRepository, { topicIds: [performanceTopicId, qualityTopicId] })
		expect(sendOfferResponse).toMatchObject({ status: 409, body: { refusal: "changed" } })
		expect(offeredRepository.sentEmails).toEqual([])
	})
})

isolatedDatabaseTest(
	"an inspection has one open offer, and a new offer can replace an offer that ran out",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { performance: performanceTopicId } = offeredRepository.topicIdByInspectionKind
			expect((await sendOffer(offeredRepository, {})).status).toBe(200)
			expect(await sendOffer(offeredRepository, {})).toMatchObject({ status: 409, body: { refusal: "changed" } })

			// expect the database to refuse a second open row by itself
			const [openOfferRow] = await loadOfferRows(performanceTopicId)
			const secondOfferRow = {
				...openOfferRow,
				id: undefined,
				token: "transfer-second",
			} as typeof topicTransferOffers.$inferInsert
			const insertError = await db
				.insert(topicTransferOffers)
				.values(secondOfferRow)
				.then(
					() => null,
					(error: unknown) => error,
				)
			expect(isUniqueViolation(insertError)).toBe(true)

			// let the offer run out, and expect the next offer to take its place
			const offerEndedAt = new Date(Date.now() - DAY_MS)
			await db
				.update(topicTransferOffers)
				.set({ expiresAt: offerEndedAt })
				.where(eq(topicTransferOffers.topicId, performanceTopicId))
			expect((await readTopicTransfer(offeredRepository)).openOffers).toEqual([])
			expect((await sendOffer(offeredRepository, {})).status).toBe(200)
			expect(await loadOfferRows(performanceTopicId)).toMatchObject([
				{ outcome: "expired", endedAt: offerEndedAt },
				{ outcome: null, endedAt: null },
			])
		})
	},
)

isolatedDatabaseTest("two offers of one inspection at the same moment leave one offer", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const sendOfferResponses = await Promise.all([sendOffer(offeredRepository, {}), sendOffer(offeredRepository, {})])
		expect(sendOfferResponses.map((sendOfferResponse) => sendOfferResponse.status).toSorted()).toEqual([200, 409])
		expect(await loadOfferRows(offeredRepository.topicIdByInspectionKind.performance)).toHaveLength(1)
		expect(offeredRepository.sentEmails).toHaveLength(1)
	})
})

isolatedDatabaseTest("a sender makes at most 20 offers in a UTC day", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, sentEmails } = offeredRepository

		// 19 offers of today with two Topics each, and one offer of yesterday
		const toWithdrawnOfferRow = (offerRowFields: {
			token: string
			topicId: string
			offeredAt?: Date
		}): typeof topicTransferOffers.$inferInsert => ({
			...offerRowFields,
			senderUserId,
			recipientEmail: "jo@example.com",
			expiresAt: new Date(Date.now() + DAY_MS),
			endedAt: new Date(),
			outcome: "withdrawn",
		})
		await db.insert(topicTransferOffers).values([
			...Array.from({ length: DAILY_TRANSFER_OFFER_LIMIT - 1 }, (_, offerIndex) => [
				toWithdrawnOfferRow({ token: `transfer-${offerIndex}`, topicId: topicIdByInspectionKind.performance }),
				toWithdrawnOfferRow({ token: `transfer-${offerIndex}`, topicId: topicIdByInspectionKind.quality }),
			]).flat(),
			toWithdrawnOfferRow({
				token: "transfer-yesterday",
				topicId: topicIdByInspectionKind.security,
				offeredAt: new Date(Date.now() - DAY_MS),
			}),
		])

		// the twentieth offer is sent, and the next offer is refused without an email
		expect((await sendOffer(offeredRepository, {})).status).toBe(200)
		const refusedOfferResponse = await sendOffer(offeredRepository, { topicIds: [topicIdByInspectionKind.quality] })
		expect(refusedOfferResponse).toMatchObject({ status: 429, body: { refusal: "limited" } })
		expect(sentEmails).toHaveLength(1)
	})
})

isolatedDatabaseTest("nobody gets an offer that they can't or don't want to take", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, addUser, sentEmails } = offeredRepository

		// add users who refuse invites, block the sender, are blocked by the sender or an admin, or close their account
		const noInvitesUserId = await addUser({ inviteAccess: "nobody" })
		const connectedOnlyUserId = await addUser({ inviteAccess: "connected" })
		const [blockerUserId, blockedUserId] = [await addUser(), await addUser()]
		await db.insert(userBlocks).values([
			{ blockerUserId, blockedUserId: senderUserId },
			{ blockerUserId: senderUserId, blockedUserId },
		])
		const closingUserId = await addUser({ closingAt: new Date() })
		const adminBlockedUserId = await addUser({ adminBlockedAt: new Date() })
		for (const userId of [
			noInvitesUserId,
			connectedOnlyUserId,
			blockerUserId,
			blockedUserId,
			closingUserId,
			adminBlockedUserId,
		]) {
			expect(await sendOffer(offeredRepository, { recipient: { userId } })).toMatchObject({
				status: 403,
				body: { refusal: "notAccepting" },
			})
		}

		// the sender, by account and by address, and an account that doesn't exist
		const [senderRow] = await db.select({ email: users.email }).from(users).where(eq(users.id, senderUserId))
		for (const refusedRecipient of [
			{ userId: senderUserId },
			{ email: senderRow?.email ?? "" },
			{ userId: "nobody" },
		]) {
			expect(await sendOffer(offeredRepository, { recipient: refusedRecipient })).toMatchObject({
				status: 422,
				body: { refusal: "unknownPerson" },
			})
		}
		expect(sentEmails).toEqual([])
		expect(await loadOfferRows(offeredRepository.topicIdByInspectionKind.performance)).toEqual([])
	})
})

isolatedDatabaseTest("an offer to an account with an unverified address also names the address", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind, addUser } = offeredRepository

		// offer an Inspection to the verified address of an account
		const verifiedUserId = await addUser({ email: "verified@example.invalid" })
		await sendOffer(offeredRepository, { recipient: { email: " Verified@Example.invalid " } })
		expect(await loadOfferRows(topicIdByInspectionKind.performance)).toMatchObject([
			{ recipientUserId: verifiedUserId, recipientEmail: null },
		])

		// offer an Inspection to an account with an unverified address, picked by its id
		const unverifiedUserId = await addUser({ email: "unverified@example.invalid", emailVerified: false })
		const sendOfferResponse = await sendOffer(offeredRepository, {
			topicIds: [topicIdByInspectionKind.quality],
			recipient: { userId: unverifiedUserId },
		})
		expect(await loadOfferRows(topicIdByInspectionKind.quality)).toMatchObject([
			{ recipientUserId: unverifiedUserId, recipientEmail: "unverified@example.invalid" },
		])
		expect(sendOfferResponse.body.openOffers[1]).toMatchObject({
			recipient: { userId: unverifiedUserId },
			recipientEmail: "unverified@example.invalid",
		})
	})
})

for (const { title, failEmail } of [
	{
		title: "an offer whose email can't be sent ends at once",
		failEmail: () => spyOn(emailModule, "sendEmail").mockResolvedValue(false),
	},
	{
		title: "an offer whose email can't be written ends at once",
		failEmail: () =>
			spyOn(inspectionReportCardRead, "readInspectionReportCard").mockRejectedValue(new Error("No report card")),
	},
]) {
	isolatedDatabaseTest(title, async () => {
		await withOfferedRepository(async (offeredRepository) => {
			failEmail()
			const sendOfferResponse = await sendOffer(offeredRepository, {})

			// the offer's row stays as withdrawn, and the modal shows no open offer
			expect(sendOfferResponse).toMatchObject({ status: 502, body: { refusal: "emailFailed" } })
			expect(await loadOfferRows(offeredRepository.topicIdByInspectionKind.performance)).toMatchObject([
				{ outcome: "withdrawn" },
			])
			expect((await readTopicTransfer(offeredRepository)).openOffers).toEqual([])
		})
	})
}
