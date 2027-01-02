// what Activity and its count say about offers of a Topic Transfer, on a disposable database.
// an offer counts until the recipient opens its page, and its end counts until the sender opens the page
import { afterEach, expect, spyOn } from "bun:test"
import type { TransferNotice } from "@carlnotes/contracts/topicTransfers"
import { db } from "@carlnotes/db"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { topics } from "@carlnotes/db/schema/topics"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { userBlocks } from "@carlnotes/db/schema/userBlocks"
import { users } from "@carlnotes/db/schema/users"
import { loadUpdateCounts } from "@carlnotes/db/updateCounts"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import { badgesRoute } from "../badges"
import { toSignedInApp } from "../testSession"
import {
	offerInspections,
	seedGitHubGrant,
	sendOfferAnswer,
	storeAsPrivateRepository,
	stubInstalledRepositoryReader,
	withOfferedRepository,
} from "./topicTransferTestFixtures"
import { loadUserTransferOffers } from "./transferNotices"
import { endTransferOffer } from "./transferOfferRows"
import { readTransferPage } from "./transferPage"

setUpInspectionRecoveryTests()
afterEach(restoreRedisClient)

// a person's notices as the badge poll gets them, with the number on the app's icon
async function readTransferBadges(userId: string): Promise<{ transferNotices: TransferNotice[]; updateCount: number }> {
	const badgesResponse = await toSignedInApp(badgesRoute, userId).request("/badges")
	const { transferNotices } = (await badgesResponse.json()) as { transferNotices: TransferNotice[] }
	return { transferNotices, updateCount: (await loadUpdateCounts([userId])).get(userId) ?? 0 }
}

// who owns a Topic now
async function loadTopicOwnerId(topicId: string): Promise<string | undefined> {
	const [topicRow] = await db.select({ ownerId: topics.ownerId }).from(topics).where(eq(topics.id, topicId))
	return topicRow?.ownerId
}

isolatedDatabaseTest("an offer counts until it is opened, and its end until the sender has seen it", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const userId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId },
			inspectionKinds: ["performance", "security"],
		})

		// two Topics in one offer are one notice, and the sender has no notice yet
		const unopenedOfferBadges = await readTransferBadges(userId)
		expect(unopenedOfferBadges.updateCount).toBe(1)
		expect(unopenedOfferBadges.transferNotices).toEqual([
			{
				offerToken,
				otherPersonName: expect.any(String),
				repositoryName: "sample/fixture",
				inspectionKinds: ["performance", "security"],
				offerOutcome: null,
				offerExpiresAt: expect.any(String),
				isNew: true,
			},
		])
		expect(await readTransferBadges(senderUserId)).toEqual({ transferNotices: [], updateCount: 0 })

		// somebody else and the sender open the page. nothing changes for the recipient
		await readTransferPage({ offerToken, userId: await addUser() })
		await readTransferPage({ offerToken, userId: senderUserId })
		expect((await readTransferBadges(userId)).updateCount).toBe(1)

		// the recipient opens the page.
		// the offer stays on the list, and nothing is accepted
		await readTransferPage({ offerToken, userId })
		const openedOfferBadges = await readTransferBadges(userId)
		expect(openedOfferBadges.updateCount).toBe(0)
		expect(openedOfferBadges.transferNotices).toMatchObject([{ offerToken, offerOutcome: null, isNew: false }])
		expect(await loadTopicOwnerId(topicIdByInspectionKind.performance)).toBe(senderUserId)

		// the sender's list shows the takeover until the sender opens the page
		expect((await sendOfferAnswer({ offerToken, userId, offerAnswer: "accept" })).status).toBe(200)
		expect(await readTransferBadges(userId)).toEqual({ transferNotices: [], updateCount: 0 })
		const senderBadges = await readTransferBadges(senderUserId)
		expect(senderBadges.updateCount).toBe(1)
		expect(senderBadges.transferNotices).toMatchObject([
			{ offerToken, offerOutcome: "accepted", inspectionKinds: ["performance", "security"], isNew: true },
		])
		expect((await readTransferPage({ offerToken, userId: senderUserId }))?.pageReader).toBe("sender")
		expect(await readTransferBadges(senderUserId)).toEqual({ transferNotices: [], updateCount: 0 })
	})
})

isolatedDatabaseTest("an offer shows only to a verified address and never from a blocked sender", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, addUser } = offeredRepository
		const recipientEmail = `unverified-${crypto.randomUUID()}@example.com`
		const recipientUserId = await addUser({ email: recipientEmail, emailVerified: false })
		await offerInspections(offeredRepository, { recipient: { email: recipientEmail }, inspectionKinds: ["quality"] })

		// the address proves nothing until it is verified
		expect(await readTransferBadges(recipientUserId)).toEqual({ transferNotices: [], updateCount: 0 })
		await db.update(users).set({ emailVerified: true }).where(eq(users.id, recipientUserId))
		expect((await readTransferBadges(recipientUserId)).updateCount).toBe(1)

		// a block after the offer hides the offer
		await db.insert(userBlocks).values({ blockerUserId: recipientUserId, blockedUserId: senderUserId })
		expect(await readTransferBadges(recipientUserId)).toEqual({ transferNotices: [], updateCount: 0 })
	})
})

isolatedDatabaseTest(
	"the sender hears of a declined offer and of an offer that ran out, but not of their own withdrawal",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const offerRecipient = { userId: await addUser() }
			const declinedOfferToken = await offerInspections(offeredRepository, {
				recipient: offerRecipient,
				inspectionKinds: ["performance"],
			})
			await offerInspections(offeredRepository, { recipient: offerRecipient, inspectionKinds: ["quality"] })
			const withdrawnOfferToken = await offerInspections(offeredRepository, {
				recipient: offerRecipient,
				inspectionKinds: ["upgrades"],
			})

			// decline the first offer, let the second offer run out, and withdraw the third offer
			await sendOfferAnswer({ offerToken: declinedOfferToken, userId: offerRecipient.userId, offerAnswer: "decline" })
			await db
				.update(topicTransferOffers)
				.set({ expiresAt: new Date(Date.now() - 1000) })
				.where(eq(topicTransferOffers.topicId, topicIdByInspectionKind.quality))
			await endTransferOffer({ offerToken: withdrawnOfferToken, offerOutcome: "withdrawn" })

			// the newest offer comes first, and the withdrawn offer isn't listed
			const senderBadges = await readTransferBadges(senderUserId)
			expect(senderBadges.updateCount).toBe(2)
			expect(senderBadges.transferNotices.map(({ offerOutcome }) => offerOutcome)).toEqual(["expired", "declined"])

			// the recipient's list is empty, because all three offers have ended
			expect(await readTransferBadges(offerRecipient.userId)).toEqual({ transferNotices: [], updateCount: 0 })
		})
	},
)

isolatedDatabaseTest(
	"a private repository shows no name before the recipient proves their access, nor to a former owner",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const userId = await addUser()
			await storeAsPrivateRepository({
				topicId: topicIdByInspectionKind.performance,
				githubGrantId: await seedGitHubGrant(senderUserId),
			})
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId },
				inspectionKinds: ["performance"],
			})
			expect((await readTransferBadges(userId)).transferNotices).toMatchObject([{ offerToken, repositoryName: null }])

			// the recipient's own GitHub access shows the repository's name
			stubInstalledRepositoryReader()
			await seedGitHubGrant(userId)
			await db
				.update(topicTransferOffers)
				.set({ recipientSeenAt: new Date() })
				.where(eq(topicTransferOffers.token, offerToken))
			expect((await readTransferBadges(userId)).transferNotices).toMatchObject([
				{ offerToken, repositoryName: "acme-labs/secret-shop" },
			])

			// the former owner reads who took the Inspection over, but not the repository's name
			expect((await sendOfferAnswer({ offerToken, userId, offerAnswer: "accept" })).status).toBe(200)
			expect((await readTransferBadges(senderUserId)).transferNotices).toMatchObject([
				{ offerToken, offerOutcome: "accepted", repositoryName: null },
			])
		})
	},
)

isolatedDatabaseTest("a slow or failing GitHub leaves out only the name, and many lists ask GitHub once", async () => {
	const storedValueByKey = stubRedisClient()
	await withOfferedRepository(async (offeredRepository) => {
		const recipientUserId = await offeredRepository.addUser()
		await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})
		const readListedRepositoryNames = async (): Promise<(string | null)[]> =>
			(await loadUserTransferOffers(recipientUserId)).listedOffers.map(({ repositoryName }) => repositoryName)

		// count the requests, and choose what each request returns
		let githubRequestCount = 0
		let sendGitHubRequest: () => Promise<{ visibility: string }>
		spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockReturnValue({
			readRepositoryById: () => {
				githubRequestCount++
				return sendGitHubRequest()
			},
		} as never)

		// a slow request delays the list for at most two seconds
		storedValueByKey.clear()
		const slowGitHubRequest = Promise.withResolvers<{ visibility: string }>()
		sendGitHubRequest = () => slowGitHubRequest.promise
		const listStartedAtMs = performance.now()
		expect(await readListedRepositoryNames()).toEqual([null])
		expect(performance.now() - listStartedAtMs).toBeLessThan(4_000)

		// the late response counts for the next lists
		slowGitHubRequest.resolve({ visibility: "public" })
		await Bun.sleep(10)
		expect(await readListedRepositoryNames()).toEqual(["sample/fixture"])
		expect(githubRequestCount).toBe(1)

		// after a failed request the next list doesn't ask GitHub again at once
		storedValueByKey.clear()
		sendGitHubRequest = async () => {
			throw new Error("GitHub is down")
		}

		// two lists in a row send one request
		expect(await readListedRepositoryNames()).toEqual([null])
		expect(await readListedRepositoryNames()).toEqual([null])
		expect(githubRequestCount).toBe(2)
	})
})
