// the estimates of an offer, on a disposable database.
// the tests check who gets estimates, whose GitHub access an estimate uses and what a failed estimate shows
import { afterEach, expect, type Mock, spyOn } from "bun:test"
import { PENDING_WAIT_HEADER } from "@carlnotes/contracts/pendingWork"
import { db } from "@carlnotes/db"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { users } from "@carlnotes/db/schema/users"
import * as inspectionReadPreview from "@carlnotes/pipeline/inspections/inspectionReadPreview"
import { seedInspectionRecoveryFixture } from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq } from "drizzle-orm"
import { toSignedInApp } from "../testSession"
import {
	FIXTURE_GITHUB_REPOSITORY_ID,
	offerInspections,
	seedGitHubGrant,
	sendOfferAnswer,
	storeAsPrivateRepository,
	stubInstalledRepositoryReader,
	withOfferedRepository,
} from "./topicTransferTestFixtures"
import { transferPageRoute } from "./transferPageRoute"

setUpInspectionRecoveryTests()
afterEach(restoreRedisClient)

// the quote of a small read, with fields that the page doesn't show
const SMALL_READ_QUOTE = {
	mode: "incremental",
	reasons: [],
	commitSha: "c".repeat(40),
	estimateCents: 600,
	estimateLowCents: 400,
	estimateHighCents: 900,
	platformHoldCents: 1200,
}

// stand in for the worker with one quote or failure for each Topic
type ReadPreviewResult = typeof SMALL_READ_QUOTE | "pending" | null | Error
function stubReadPreviews(
	toReadPreviewResult: (topicId: string) => ReadPreviewResult,
): Mock<typeof inspectionReadPreview.previewInspectionReadOptions> {
	return spyOn(inspectionReadPreview, "previewInspectionReadOptions").mockImplementation(async (topicId) => {
		const readPreviewResult = toReadPreviewResult(topicId)
		if (readPreviewResult instanceof Error) {
			throw readPreviewResult
		}

		// wrap the quote the way a read preview returns it
		return readPreviewResult && readPreviewResult !== "pending"
			? ({ quote: readPreviewResult } as never)
			: readPreviewResult
	})
}

// ask for the estimates of an offer as one person, the way the page does
async function requestTransferEstimates(
	offerToken: string,
	userId: string | null,
): Promise<{ status: number; body: unknown }> {
	const transferPageApp = userId ? toSignedInApp(transferPageRoute, userId) : transferPageRoute
	const transferEstimatesResponse = await transferPageApp.request(`/topic-transfers/${offerToken}/estimates`, {
		method: "POST",
		headers: { [PENDING_WAIT_HEADER]: "poll" },
	})
	return { status: transferEstimatesResponse.status, body: await transferEstimatesResponse.json() }
}

isolatedDatabaseTest(
	"only the recipient of an open offer gets estimates, made for them as the next owner",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const recipientEmail = `jo-${topicIdByInspectionKind.performance}@example.com`
			const recipientUserId = await addUser({ email: recipientEmail, emailVerified: false })
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { email: recipientEmail },
				inspectionKinds: ["performance", "security"],
			})
			const readPreviewSpy = stubReadPreviews(() => SMALL_READ_QUOTE)

			// a visitor, another account, the sender, and the address before it is verified
			expect(await requestTransferEstimates(offerToken, null)).toMatchObject({ status: 401 })
			for (const userId of [await addUser(), senderUserId, recipientUserId]) {
				expect(await requestTransferEstimates(offerToken, userId)).toEqual({
					status: 404,
					body: { error: "not found" },
				})
			}
			expect(readPreviewSpy).not.toHaveBeenCalled()

			// verify the recipient's address. the recipient hasn't connected GitHub
			await db.update(users).set({ emailVerified: true }).where(eq(users.id, recipientUserId))
			const expectedEstimate = {
				readMode: "incremental",
				readReasons: [],
				estimateCents: 600,
				estimateLowCents: 400,
				estimateHighCents: 900,
			}
			expect(await requestTransferEstimates(offerToken, recipientUserId)).toEqual({
				status: 200,
				body: {
					planRefusal: "planWithoutInspections",
					estimates: [
						{ inspectionKind: "performance", estimate: expectedEstimate },
						{ inspectionKind: "security", estimate: expectedEstimate },
					],
				},
			})
			const nextOwner = { userId: recipientUserId, githubGrantId: null }
			expect(readPreviewSpy.mock.calls).toEqual(
				[topicIdByInspectionKind.performance, topicIdByInspectionKind.security].map((topicId) => [
					topicId,
					recipientUserId,
					{ ownerFull: false, pendingWait: "poll", nextOwner },
				]),
			)

			// an ended offer has no estimates
			await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "decline" })
			expect(await requestTransferEstimates(offerToken, recipientUserId)).toMatchObject({ status: 404 })
		})
	},
)

isolatedDatabaseTest("a private repository gets estimates only with the recipient's own access", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		await storeAsPrivateRepository({
			topicId: topicIdByInspectionKind.performance,
			githubGrantId: await seedGitHubGrant(senderUserId),
		})
		const recipientUserId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance"],
		})
		const readPreviewSpy = stubReadPreviews(() => SMALL_READ_QUOTE)
		stubInstalledRepositoryReader()
		expect(await requestTransferEstimates(offerToken, recipientUserId)).toMatchObject({ status: 404 })
		expect(readPreviewSpy).not.toHaveBeenCalled()

		// connect GitHub
		const githubGrantId = await seedGitHubGrant(recipientUserId)
		expect(await requestTransferEstimates(offerToken, recipientUserId)).toMatchObject({ status: 200 })
		expect(readPreviewSpy.mock.lastCall?.[2]).toMatchObject({ nextOwner: { userId: recipientUserId, githubGrantId } })
	})
})

isolatedDatabaseTest(
	"one running estimate keeps all of them pending, and a failed estimate leaves the other prices",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { topicIdByInspectionKind, addUser } = offeredRepository
			const recipientUserId = await addUser()
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: recipientUserId },
				inspectionKinds: ["performance", "quality", "upgrades"],
			})
			const readPreviewResultByTopicId = new Map<string, ReadPreviewResult>([
				[topicIdByInspectionKind.performance, SMALL_READ_QUOTE],
				[topicIdByInspectionKind.quality, "pending"],
				[topicIdByInspectionKind.upgrades, null],
			])
			stubReadPreviews((topicId) => readPreviewResultByTopicId.get(topicId) ?? null)
			expect(await requestTransferEstimates(offerToken, recipientUserId)).toEqual({
				status: 202,
				body: { status: "pending" },
			})

			// let the worker fail for one Inspection, and GitHub for another
			const reportErrorName = spyOn(monitoring, "reportErrorName").mockImplementation(() => {})
			readPreviewResultByTopicId.set(topicIdByInspectionKind.quality, new Error("GitHub is down"))
			const { body: transferEstimatesBody } = await requestTransferEstimates(offerToken, recipientUserId)
			expect(transferEstimatesBody).toMatchObject({
				estimates: [
					{ inspectionKind: "performance", estimate: { estimateCents: 600 } },
					{ inspectionKind: "quality", estimate: null },
					{ inspectionKind: "upgrades", estimate: null },
				],
			})
			expect(reportErrorName.mock.calls.map(([, , reportContext]) => reportContext)).toEqual([
				{ step: "nextOwnerEstimate" },
			])
		})
	},
)

isolatedDatabaseTest("a failed estimate doesn't run again while the page polls for the other prices", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind, addUser } = offeredRepository
		const recipientUserId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: recipientUserId },
			inspectionKinds: ["performance", "quality"],
		})
		const readPreviewResultByTopicId = new Map<string, ReadPreviewResult>([
			[topicIdByInspectionKind.performance, "pending"],
			[topicIdByInspectionKind.quality, new Error("GitHub is down")],
		])
		const readPreviewSpy = stubReadPreviews((topicId) => readPreviewResultByTopicId.get(topicId) ?? null)
		spyOn(monitoring, "reportErrorName").mockImplementation(() => {})

		// the page polls until the last price is there
		stubRedisClient()
		expect(await requestTransferEstimates(offerToken, recipientUserId)).toMatchObject({ status: 202 })
		expect(await requestTransferEstimates(offerToken, recipientUserId)).toMatchObject({ status: 202 })
		readPreviewResultByTopicId.set(topicIdByInspectionKind.performance, SMALL_READ_QUOTE)
		expect(await requestTransferEstimates(offerToken, recipientUserId)).toMatchObject({
			status: 200,
			body: { estimates: [{ estimate: { estimateCents: 600 } }, { estimate: null }] },
		})
		expect(
			readPreviewSpy.mock.calls.filter(([topicId]) => topicId === topicIdByInspectionKind.performance),
		).toHaveLength(3)
		expect(readPreviewSpy.mock.calls.filter(([topicId]) => topicId === topicIdByInspectionKind.quality)).toHaveLength(1)
	})
})

isolatedDatabaseTest(
	"the estimates say if the plan includes no Inspection or has no room for the repository",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const recipientUserId = await offeredRepository.addUser()
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: recipientUserId },
				inspectionKinds: ["performance"],
			})
			stubReadPreviews(() => SMALL_READ_QUOTE)

			// ask again with another plan or role
			const requestPlanRefusal = async (userFields: Partial<typeof users.$inferInsert>): Promise<unknown> => {
				await db.update(users).set(userFields).where(eq(users.id, recipientUserId))
				const { body: transferEstimatesBody } = await requestTransferEstimates(offerToken, recipientUserId)
				return (transferEstimatesBody as { planRefusal: unknown }).planRefusal
			}

			// the Free plan includes no Inspection
			expect(await requestPlanRefusal({ plan: "free" })).toBe("planWithoutInspections")
			expect(await requestPlanRefusal({ plan: "enterprise" })).toBeNull()

			// Enterprise inspects one repository, and the recipient already inspects another repository
			const { topicId } = await seedInspectionRecoveryFixture("performance", recipientUserId)
			await db
				.update(inspectionRepositories)
				.set({ githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID + 1 })
				.where(eq(inspectionRepositories.topicId, topicId))

			// a larger plan and an admin have room for this repository too
			expect(await requestPlanRefusal({ plan: "enterprise" })).toBe("overRepositoryLimit")
			expect(await requestPlanRefusal({ plan: "enterpriseGrowth" })).toBeNull()
			expect(await requestPlanRefusal({ plan: "free", role: "admin" })).toBeNull()
		})
	},
)
