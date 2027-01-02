// who may hand an Inspection over through the routes, on a disposable database.
// the tests also check the analytics event of each request
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import { teamMembers, teams } from "@carlnotes/db/schema/teams"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as analytics from "@carlnotes/server/analytics"
import { eq } from "drizzle-orm"
import { apiRoute } from "../api"
import { signInAs, toJsonRequest, toSignedInApp } from "../testSession"
import { topicTransferRoute } from "./topicTransferRoute"
import { loadOfferRows, offerInspections, sendOfferAnswer, withOfferedRepository } from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the request that offers one Topic to an address without an account
const toOfferRequest = (topicId: string): RequestInit =>
	toJsonRequest({ topicIds: [topicId], recipient: { email: "jo@example.com" } })

// the status of a user's read, offer and withdrawal of a Topic
async function sendTransferRequests({ userId, topicId }: { userId: string; topicId: string }): Promise<number[]> {
	const signedInApp = toSignedInApp(topicTransferRoute, userId)
	const responseStatuses: number[] = []
	for (const transferRequest of [{}, toOfferRequest(topicId), { method: "DELETE" }]) {
		responseStatuses.push((await signedInApp.request(`/topics/${topicId}/transfer`, transferRequest)).status)
	}
	return responseStatuses
}

isolatedDatabaseTest("only an admin who owns the inspection reads, makes or withdraws an offer", async () => {
	await withOfferedRepository(async ({ senderUserId, topicIdByInspectionKind, addUser, sentEmails }) => {
		const { performance: performanceTopicId, quality: qualityTopicId } = topicIdByInspectionKind
		await db.update(topics).set({ visibility: "public" }).where(eq(topics.id, performanceTopicId))

		// add another admin, a follower, and the leader of the Team that the Topic belongs to
		const [otherAdminId, subscriberId, teamLeaderId] = [
			await addUser({ role: "admin" }),
			await addUser(),
			await addUser(),
		]
		await db.insert(subscriptions).values({ topicId: performanceTopicId, subscriberUserId: subscriberId })
		const [teamRow] = await db
			.insert(teams)
			.values({ name: `Team ${performanceTopicId}` })
			.returning()
		const teamId = teamRow?.id ?? ""
		await db.insert(teamMembers).values([
			{ teamId, userId: teamLeaderId, role: "leader" },
			{ teamId, userId: senderUserId, role: "member" },
		])
		await db.update(topics).set({ teamId }).where(eq(topics.id, performanceTopicId))
		try {
			for (const userId of [otherAdminId, subscriberId, teamLeaderId]) {
				expect(await sendTransferRequests({ userId, topicId: performanceTopicId })).toEqual([403, 403, 403])
			}

			// a Topic that the user can't open returns the same as a missing Topic
			expect(await sendTransferRequests({ userId: otherAdminId, topicId: qualityTopicId })).toEqual([404, 404, 404])
			expect(await sendTransferRequests({ userId: senderUserId, topicId: "missing" })).toEqual([404, 404, 404])

			// make the owner a user without the admin role
			await db.update(users).set({ role: "user" }).where(eq(users.id, senderUserId))
			expect(await sendTransferRequests({ userId: senderUserId, topicId: performanceTopicId })).toEqual([403, 403, 403])
			expect(await loadOfferRows(performanceTopicId)).toEqual([])
			expect(sentEmails).toEqual([])

			// make the owner an admin again
			await db.update(users).set({ role: "admin" }).where(eq(users.id, senderUserId))
			expect(await sendTransferRequests({ userId: senderUserId, topicId: performanceTopicId })).toEqual([200, 200, 200])
		} finally {
			await db.delete(teams).where(eq(teams.id, teamId))
		}
	})
})

isolatedDatabaseTest("no other kind of Topic can be handed over", async () => {
	await withOfferedRepository(async ({ senderUserId }) => {
		const topicRows = await db
			.insert(topics)
			.values([
				{ ownerId: senderUserId, name: "Coffee", topicKind: "topic", visibility: "public" },
				{
					ownerId: senderUserId,
					name: "Zod",
					topicKind: "skill",
					packageSkill: { registry: "npm", name: `zod-${crypto.randomUUID()}` },
					visibility: "public",
				},
				{ ownerId: senderUserId, name: "Releases", topicKind: "releases", visibility: "public" },
			])
			.returning({ id: topics.id })
		for (const topicRow of topicRows) {
			expect(await sendTransferRequests({ userId: senderUserId, topicId: topicRow.id })).toEqual([403, 403, 403])
		}
	})
})

isolatedDatabaseTest("a visitor is turned away, also with a key in place of a session", async () => {
	await withOfferedRepository(async ({ topicIdByInspectionKind: { performance: performanceTopicId } }) => {
		signInAs(null)
		for (const keyHeaders of [{}, { authorization: "Bearer agent-key" }]) {
			for (const transferRequest of [{}, toOfferRequest(performanceTopicId), { method: "DELETE" }] as RequestInit[]) {
				const transferResponse = await apiRoute.request(`/api/topics/${performanceTopicId}/transfer`, {
					...transferRequest,
					headers: { "content-type": "application/json", ...keyHeaders } as HeadersInit,
				})
				expect(transferResponse.status).toBe(401)
			}
		}
		expect(await loadOfferRows(performanceTopicId)).toEqual([])
	})
})

isolatedDatabaseTest(
	"each request of the sender sends its event without a repository, a name or an address",
	async () => {
		await withOfferedRepository(
			async ({
				senderUserId,
				topicIdByInspectionKind: { performance: performanceTopicId, quality: qualityTopicId },
				addUser,
			}) => {
				const trackEvent = spyOn(analytics, "trackEvent").mockImplementation(() => {})
				const signedInApp = toSignedInApp(topicTransferRoute, senderUserId)
				const recipientUserId = await addUser()

				// send an offer, a refused offer and two withdrawals. the second withdrawal sends no event
				const offerRequest = toJsonRequest({
					topicIds: [performanceTopicId, qualityTopicId],
					recipient: { userId: recipientUserId },
				})
				await signedInApp.request(`/topics/${performanceTopicId}/transfer`, offerRequest)
				await signedInApp.request(`/topics/${performanceTopicId}/transfer`, offerRequest)
				await signedInApp.request(`/topics/${qualityTopicId}/transfer`, { method: "DELETE" })
				await signedInApp.request(`/topics/${qualityTopicId}/transfer`, { method: "DELETE" })
				const sentEvents = trackEvent.mock.calls.filter(([eventName]) => eventName.startsWith("topic_transfer"))
				expect(sentEvents).toMatchObject([
					["topic_transfer_offered", senderUserId, { inspectionCount: 2, recipientKind: "account" }],
					["topic_transfer_refused", senderUserId, { step: "offer", reason: "changed" }],
					["topic_transfer_withdrawn", senderUserId, {}],
				])
				expect(JSON.stringify(sentEvents)).not.toMatch(/sample|fixture|@|transfer-/)
				expect(JSON.stringify(sentEvents)).not.toContain(recipientUserId)
			},
		)
	},
)

isolatedDatabaseTest("each answer sends its event without a repository, a name or an address", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const recipientUserId = await offeredRepository.addUser()
		const offerRecipient = { userId: recipientUserId }
		const declinedOfferToken = await offerInspections(offeredRepository, {
			recipient: offerRecipient,
			inspectionKinds: ["performance"],
		})
		const acceptedOfferToken = await offerInspections(offeredRepository, {
			recipient: offerRecipient,
			inspectionKinds: ["quality", "security"],
		})
		const trackEvent = spyOn(analytics, "trackEvent").mockImplementation(() => {})

		// decline one offer, answer the ended offer twice, and accept the other offer
		await sendOfferAnswer({ offerToken: declinedOfferToken, userId: recipientUserId, offerAnswer: "decline" })
		await sendOfferAnswer({ offerToken: declinedOfferToken, userId: recipientUserId, offerAnswer: "decline" })
		await sendOfferAnswer({ offerToken: declinedOfferToken, userId: recipientUserId, offerAnswer: "accept" })
		await sendOfferAnswer({ offerToken: acceptedOfferToken, userId: recipientUserId, offerAnswer: "accept" })
		const sentEvents = trackEvent.mock.calls.filter(([eventName]) => eventName.startsWith("topic_transfer"))
		expect(sentEvents).toMatchObject([
			["topic_transfer_declined", recipientUserId, {}],
			["topic_transfer_refused", recipientUserId, { step: "decline", reason: "ended" }],
			["topic_transfer_refused", recipientUserId, { step: "accept", reason: "ended" }],
			["topic_transfer_accepted", recipientUserId, { inspectionCount: 2 }],
		])
		expect(JSON.stringify(sentEvents)).not.toMatch(/sample|fixture|@|transfer-/)
	})
})
