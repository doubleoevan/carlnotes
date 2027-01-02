// the takeover of a private repository's Inspection, on a disposable database.
// the takeover needs the recipient's own GitHub access, and nobody else can read the Inspection after that
import { afterEach, expect } from "bun:test"
import { db } from "@carlnotes/db"
import { authorizedRepositoryColumns } from "@carlnotes/db/inspectionMetadata"
import { restoreRedisClient, stubRedisClient } from "@carlnotes/db/redisClientStub"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eq } from "drizzle-orm"
import { readRecipientRepositoryAccess } from "./offeredRepositoryAccess"
import { dumpRowsWithIds, loadInspectionId, toChangedTableNames, withTopicHistory } from "./topicHistoryTestFixtures"
import {
	FIXTURE_GITHUB_REPOSITORY_ID,
	loadTopicReaderIds,
	offerInspections,
	seedGitHubGrant,
	sendOfferAnswer,
	storeAsPrivateRepository,
	stubGitHubRepositoryReader,
	stubInstalledRepositoryReader,
	withOfferedRepository,
} from "./topicTransferTestFixtures"
import { readTransferPage } from "./transferPage"

setUpInspectionRecoveryTests()
afterEach(restoreRedisClient)

// how a private repository is stored, with no name in its plain columns
const PRIVATE_REPOSITORY_COLUMNS = {
	repositoryVisibility: "private",
	accessChange: null,
	plainGithubOwner: "selected",
	plainGithubName: "repository",
}

// a repository's row with the plain columns, and the name that a reader with access sees
// biome-ignore lint/nursery/useExplicitReturnType: the row's type is the projection's generated type
async function loadRepositoryRow(topicId: string) {
	const [repositoryRow] = await db
		.select({
			ownerId: inspectionRepositories.ownerId,
			githubGrantId: inspectionRepositories.githubGrantId,
			repositoryVisibility: inspectionRepositories.repositoryVisibility,
			accessChange: inspectionRepositories.accessChange,
			plainGithubOwner: inspectionRepositories.githubOwner,
			plainGithubName: inspectionRepositories.githubName,
			readableGithubName: authorizedRepositoryColumns.githubName,
		})
		.from(inspectionRepositories)
		.where(eq(inspectionRepositories.topicId, topicId))
	return repositoryRow
}

isolatedDatabaseTest(
	"a private repository's Inspection moves only with the recipient's own access, and its former readers lose it",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			// the sender reads the private repository with their own access
			const { senderUserId, topicIdByInspectionKind, addUser, sentEmails } = offeredRepository
			const topicId = topicIdByInspectionKind.performance
			const senderGrantId = await seedGitHubGrant(senderUserId)
			await storeAsPrivateRepository({ topicId, githubGrantId: senderGrantId })

			// offer the Inspection to a person who hasn't connected GitHub
			const topicHistoryOptions = {
				topicId,
				inspectionId: await loadInspectionId(topicId),
				ownerId: senderUserId,
				addUser,
			}
			await withTopicHistory(topicHistoryOptions, async ({ subscriberId, teamMemberId }) => {
				const nextOwnerId = await addUser()
				const offerToken = await offerInspections(offeredRepository, {
					recipient: { userId: nextOwnerId },
					inspectionKinds: ["performance"],
				})
				const acceptOffer = (): ReturnType<typeof sendOfferAnswer> =>
					sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
				const refusedResponse = { status: 409, body: { refusal: "repositoryUnavailable" as const } }

				// a missing or a revoked access moves nothing, and the takeover never uses the sender's access
				const usedGrants = stubInstalledRepositoryReader()
				const rowsBeforeChange = await dumpRowsWithIds([topicId, senderUserId, nextOwnerId])
				expect(await acceptOffer()).toEqual(refusedResponse)
				const nextOwnerGrantId = await seedGitHubGrant(nextOwnerId, new Date())
				expect(await acceptOffer()).toEqual(refusedResponse)
				expect(usedGrants).toEqual([])

				// the person's access is back, and the page reads the repository with it
				const restoreGrant = (): Promise<unknown> =>
					db
						.update(githubRepositoryGrants)
						.set({ revokedAt: null })
						.where(eq(githubRepositoryGrants.id, nextOwnerGrantId))
				await restoreGrant()
				const privateShopRepository = {
					githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
					repositoryName: "acme-labs/secret-shop",
					repositoryVisibility: "private",
				}
				const recipientAccess = { recipientUserId: nextOwnerId, offeredRepository: privateShopRepository }

				// GitHub no longer accepts their access
				stubInstalledRepositoryReader("accessLost")
				expect(await readRecipientRepositoryAccess(recipientAccess)).toEqual({ repositoryAccess: "private" })
				expect(await acceptOffer()).toEqual(refusedResponse)

				// GitHub doesn't respond, and none of it has changed the Inspection
				await restoreGrant()
				stubInstalledRepositoryReader(new Error("GitHub is down"))
				expect(await readRecipientRepositoryAccess(recipientAccess)).toEqual({ repositoryAccess: "unavailable" })
				expect(await acceptOffer()).toEqual(refusedResponse)
				expect(
					toChangedTableNames({
						rowsBeforeChange,
						rowsAfterChange: await dumpRowsWithIds([topicId, senderUserId, nextOwnerId]),
					}),
				).toEqual(["github_repository_grants"])

				// the recipient's own access moves the Inspection, and the Inspection stays bound to that access alone
				const takeoverUsedGrants = stubInstalledRepositoryReader()
				const acceptOfferResponse = await acceptOffer()
				expect(acceptOfferResponse.status).toBe(200)
				expect(takeoverUsedGrants).toEqual([[nextOwnerId, nextOwnerGrantId]])
				expect(await loadRepositoryRow(topicId)).toEqual({
					...PRIVATE_REPOSITORY_COLUMNS,
					ownerId: nextOwnerId,
					githubGrantId: nextOwnerGrantId,
					readableGithubName: "secret-shop",
				})

				// the new owner is the only reader, and no email names the repository
				expect(await loadTopicReaderIds(topicId, [senderUserId, nextOwnerId, subscriberId, teamMemberId])).toEqual([
					nextOwnerId,
				])
				expect(sentEmails).toHaveLength(2)
				expect(JSON.stringify(sentEmails)).not.toContain("secret-shop")
				expect(JSON.stringify(sentEmails)).not.toContain("acme-labs")
			})
		})
	},
	20_000,
)

isolatedDatabaseTest("a public repository that turned private since the offer closes with the takeover", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser, sentEmails } = offeredRepository
		const topicId = topicIdByInspectionKind.performance
		await db.update(topics).set({ visibility: "public" }).where(eq(topics.id, topicId))
		const nextOwnerId = await addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: nextOwnerId },
			inspectionKinds: ["performance"],
		})

		// let GitHub report the repository as private, and give the recipient their own access
		stubGitHubRepositoryReader("private")
		stubInstalledRepositoryReader()
		const nextOwnerGrantId = await seedGitHubGrant(nextOwnerId)
		expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
			status: 200,
		})

		// the repository's name is stored encrypted from now on, and nobody else can open the page
		expect(await loadRepositoryRow(topicId)).toEqual({
			...PRIVATE_REPOSITORY_COLUMNS,
			ownerId: nextOwnerId,
			githubGrantId: nextOwnerGrantId,
			readableGithubName: "fixture",
		})
		const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
		expect(topicRow?.visibility).toBe("private")
		expect(await loadTopicReaderIds(topicId, [senderUserId, nextOwnerId])).toEqual([nextOwnerId])

		// the email to the former owner doesn't name the repository
		expect(sentEmails.at(-1)?.subject).not.toContain("fixture")
		expect(sentEmails.at(-1)?.plainTextContent).not.toContain("sample/fixture")
	})
})

isolatedDatabaseTest(
	"a repository that turns private after the page was read needs the recipient's own access",
	async () => {
		stubRedisClient()
		await withOfferedRepository(async (offeredRepository) => {
			const { topicIdByInspectionKind, addUser, sentEmails } = offeredRepository
			const nextOwnerId = await addUser()
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: nextOwnerId },
				inspectionKinds: ["performance"],
			})
			const readTransferPageAsNextOwner = (): ReturnType<typeof readTransferPage> =>
				readTransferPage({ offerToken, userId: nextOwnerId })
			expect(await readTransferPageAsNextOwner()).toMatchObject({
				repositoryAccess: "visible",
				repositoryName: "sample/fixture",
			})

			// the takeover ignores the stored visibility of a minute ago, and the page shows what the takeover read
			stubGitHubRepositoryReader("private")
			stubInstalledRepositoryReader()
			const acceptOffer = (): ReturnType<typeof sendOfferAnswer> =>
				sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
			expect(await acceptOffer()).toEqual({ status: 409, body: { refusal: "repositoryUnavailable" } })
			expect(await readTransferPageAsNextOwner()).toMatchObject({ repositoryAccess: "private", repositoryName: null })

			// the recipient's own access moves the Inspection, and the former owner's email doesn't name the repository
			await seedGitHubGrant(nextOwnerId)
			expect(await acceptOffer()).toMatchObject({ status: 200 })
			expect((await loadRepositoryRow(topicIdByInspectionKind.performance))?.repositoryVisibility).toBe("private")
			expect(sentEmails.at(-1)?.plainTextContent).not.toContain("sample/fixture")
		})
	},
)
