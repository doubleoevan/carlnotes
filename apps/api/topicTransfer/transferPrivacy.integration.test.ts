// what each person can read on an offer's page and anywhere else in the api, on a disposable database.
// the page shows a finding, Security's grade and a private repository's name only to the signed-in recipient
import { expect } from "bun:test"
import type { TransferPageResponse } from "@carlnotes/contracts/topicTransfers"
import { db } from "@carlnotes/db"
import { inspectionFindings, inspections } from "@carlnotes/db/schema/inspections"
import { users } from "@carlnotes/db/schema/users"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { finishFixtureReport } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq } from "drizzle-orm"
import { apiRoute } from "../api"
import { PRIVATE_NO_STORE_CACHE_CONTROL } from "../edgeCache"
import { signInAs } from "../testSession"
import { loadTestReadIds, readEveryRouteAndTool, type TestReadIds, toReadNamesWithText } from "./apiReadTestFixtures"
import {
	FIXTURE_INSPECTION_FINDING_MECHANISM,
	loadInspectionId,
	PODCAST_EPISODE_TITLE,
	withTopicHistory,
} from "./topicHistoryTestFixtures"
import {
	loadOfferRows,
	type OfferedRepositoryFixture,
	offerInspections,
	seedGitHubGrant,
	sendOfferAnswer,
	storeAsPrivateRepository,
	stubGitHubRepositoryReader,
	stubInstalledRepositoryReader,
	toTestReportCard,
	withOfferedRepository,
} from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the words of Security's finding and its grade
const SECURITY_FINDING_MECHANISM = "Returns any customer's order"
const SECURITY_SCORE = 73.37

// the route of an offer's page, and the reads that may name its repository.
// the badge poll lists the offer for Activity, and read_activity lists it for an agent
const TRANSFER_PAGE_ROUTE = "/api/topic-transfers/:token"
const READ_NAMES_SHOWING_REPOSITORY = ["/api/badges", TRANSFER_PAGE_ROUTE, "read_activity"]

// an offer of Performance and Security to a person who has yet to verify their address
type OfferedTopicHistory = OfferedRepositoryFixture & {
	recipientUserId: string
	otherUserId: string
	testReadIds: TestReadIds
}

// offer Performance with its whole history, and Security with a report of its own.
// the repository is public or private
async function withOfferedTopicHistory(
	{ isPrivateRepository }: { isPrivateRepository: boolean },
	runTest: (offeredTopicHistory: OfferedTopicHistory) => Promise<void>,
): Promise<void> {
	await withOfferedRepository(async (offeredRepository) => {
		const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
		const { performance: performanceTopicId, security: securityTopicId } = topicIdByInspectionKind
		const topicHistoryOptions = {
			topicId: performanceTopicId,
			inspectionId: await loadInspectionId(performanceTopicId),
			ownerId: senderUserId,
			addUser,
		}
		await withTopicHistory(topicHistoryOptions, async (topicHistory) => {
			// give Security a report of its own
			await seedSecurityReport({ topicId: securityTopicId, billedUserId: senderUserId })

			// store the repository as private, and connect the sender's own GitHub access
			if (isPrivateRepository) {
				const senderGrantId = await seedGitHubGrant(senderUserId)
				await storeAsPrivateRepository({ topicId: performanceTopicId, githubGrantId: senderGrantId })
				await storeAsPrivateRepository({ topicId: securityTopicId, githubGrantId: senderGrantId })
			}

			// offer both Inspections to the address of an account
			const recipientUserId = await addUser({ email: `jo-${performanceTopicId}@example.com`, emailVerified: false })
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { email: `jo-${performanceTopicId}@example.com` },
				inspectionKinds: ["performance", "security"],
			})
			const testReadIds = await loadTestReadIds({
				topicId: performanceTopicId,
				ownerId: senderUserId,
				offerToken,
				topicHistory,
			})
			await runTest({ ...offeredRepository, recipientUserId, otherUserId: await addUser(), testReadIds })
		})
	})
}

// end Security's Inspection with a finding and a grade that no other report has
async function seedSecurityReport({ topicId, billedUserId }: { topicId: string; billedUserId: string }): Promise<void> {
	// store the report with its finding
	const inspectionId = await loadInspectionId(topicId)
	await finishFixtureReport({ topicId, inspectionId, billedUserId })

	// give the finding its own words
	await db
		.update(inspectionFindings)
		.set({ mechanism: SECURITY_FINDING_MECHANISM })
		.where(eq(inspectionFindings.topicId, topicId))

	// give the report its own grade
	await db
		.update(inspections)
		.set({ reportCard: toTestReportCard(SECURITY_SCORE) })
		.where(eq(inspections.id, inspectionId))
}

// verify the recipient's address, as the link in the email does
async function verifyEmailAddress(userId: string): Promise<void> {
	await db.update(users).set({ emailVerified: true }).where(eq(users.id, userId))
}

// the reads that show each secret
type ReadNamesBySecret = Record<
	| "performanceFinding"
	| "podcastEpisode"
	| "securityFinding"
	| "securityScore"
	| "publicRepositoryName"
	| "privateRepositoryName",
	string[]
>
const NO_READ_NAMES: ReadNamesBySecret = {
	performanceFinding: [],
	podcastEpisode: [],
	securityFinding: [],
	securityScore: [],
	publicRepositoryName: [],
	privateRepositoryName: [],
}

// read the whole api as one person, and return where each secret shows
async function findReadNamesBySecret(userId: string | null, testReadIds: TestReadIds): Promise<ReadNamesBySecret> {
	const testReads = await readEveryRouteAndTool({
		userId,
		testReadIds,
		searchTexts: [FIXTURE_INSPECTION_FINDING_MECHANISM, PODCAST_EPISODE_TITLE],
	})
	return {
		performanceFinding: toReadNamesWithText(testReads, FIXTURE_INSPECTION_FINDING_MECHANISM),
		podcastEpisode: toReadNamesWithText(testReads, PODCAST_EPISODE_TITLE),
		securityFinding: toReadNamesWithText(testReads, SECURITY_FINDING_MECHANISM),
		securityScore: toReadNamesWithText(testReads, String(SECURITY_SCORE)),
		publicRepositoryName: toReadNamesWithText(testReads, "sample/fixture"),
		privateRepositoryName: [
			...toReadNamesWithText(testReads, "secret-shop"),
			...toReadNamesWithText(testReads, "acme-labs"),
		],
	}
}

// an offer's page as one person gets it, with the header that keeps it out of every cache
async function requestTransferPage(userId: string | null, offerToken: string): Promise<TransferPageResponse> {
	signInAs(userId)
	const transferPageResponse = await apiRoute.request(`/api/topic-transfers/${offerToken}`)
	expect(transferPageResponse.headers.get("Cache-Control")).toBe(PRIVATE_NO_STORE_CACHE_CONTROL)
	return (await transferPageResponse.json()) as TransferPageResponse
}

isolatedDatabaseTest(
	"everybody sees a public repository's report cards, and only the recipient sees its issues and Security",
	async () => {
		await withOfferedTopicHistory({ isPrivateRepository: false }, async (offeredTopicHistory) => {
			const { recipientUserId, otherUserId, senderUserId, topicIdByInspectionKind, testReadIds, sentEmails } =
				offeredTopicHistory
			for (const userId of [null, otherUserId, recipientUserId]) {
				expect(await findReadNamesBySecret(userId, testReadIds)).toEqual({
					...NO_READ_NAMES,
					publicRepositoryName: [TRANSFER_PAGE_ROUTE],
				})
			}
			const visitorPage = await requestTransferPage(null, testReadIds.offerToken)
			expect(visitorPage).toMatchObject({
				offerOutcome: null,
				pageReader: "visitor",
				repositoryAccess: "visible",
				repositoryName: "sample/fixture",
				ownTopics: [],
			})
			expect(visitorPage.offeredInspections).toEqual([
				{
					inspectionKind: "performance",
					isKeptOpen: true,
					reportCard: expect.objectContaining({ score: 82, openCount: 1 }),
				},
				{ inspectionKind: "security", isKeptOpen: false, reportCard: null },
			])

			// the recipient before and after verifying the address
			expect((await requestTransferPage(otherUserId, testReadIds.offerToken)).pageReader).toBe("otherUser")
			expect((await requestTransferPage(recipientUserId, testReadIds.offerToken)).pageReader).toBe("unverifiedUser")
			expect((await loadOfferRows(topicIdByInspectionKind.performance)).at(-1)?.recipientSeenAt).toBeNull()
			await verifyEmailAddress(recipientUserId)
			expect(await findReadNamesBySecret(recipientUserId, testReadIds)).toEqual({
				...NO_READ_NAMES,
				performanceFinding: [TRANSFER_PAGE_ROUTE],
				securityFinding: [TRANSFER_PAGE_ROUTE],
				securityScore: [TRANSFER_PAGE_ROUTE],
				publicRepositoryName: READ_NAMES_SHOWING_REPOSITORY,
			})
			const recipientPage = await requestTransferPage(recipientUserId, testReadIds.offerToken)
			expect(recipientPage).toMatchObject({ pageReader: "recipient", repositoryName: "sample/fixture" })
			expect(recipientPage.offeredInspections).toMatchObject([
				{
					inspectionKind: "performance",
					isKeptOpen: true,
					issues: [{ title: FIXTURE_INSPECTION_FINDING_MECHANISM, impact: "high" }],
				},
				{
					inspectionKind: "security",
					isKeptOpen: false,
					reportCard: { score: SECURITY_SCORE },
					issues: [{ title: SECURITY_FINDING_MECHANISM, impact: "high" }],
				},
			])
			expect((await loadOfferRows(topicIdByInspectionKind.performance)).at(-1)?.recipientSeenAt).toBeDate()

			// the same reads show the sender every text, but the sender's page of the offer lists no issue
			const senderReadNames = await findReadNamesBySecret(senderUserId, testReadIds)
			expect(senderReadNames.performanceFinding).toEqual(
				expect.arrayContaining([
					"/api/topics/:id/inspection-findings",
					"/api/topics/:id/fix-prompt",
					"read_inspection_findings",
				]),
			)
			expect(senderReadNames.podcastEpisode).toEqual(
				expect.arrayContaining(["/api/topics/:id/page", "/api/episodes/:id"]),
			)
			expect(senderReadNames.performanceFinding).not.toContain(TRANSFER_PAGE_ROUTE)

			// the email names the repository, and neither an issue nor the grade of Security
			expect(JSON.stringify(sentEmails)).toContain("sample/fixture")
			for (const secretText of [
				FIXTURE_INSPECTION_FINDING_MECHANISM,
				SECURITY_FINDING_MECHANISM,
				String(SECURITY_SCORE),
			]) {
				expect(JSON.stringify(sentEmails)).not.toContain(secretText)
			}
		})
	},
	30_000,
)

isolatedDatabaseTest(
	"an offer names no private repository before the recipient proves their own access",
	async () => {
		await withOfferedTopicHistory({ isPrivateRepository: true }, async (offeredTopicHistory) => {
			const { recipientUserId, otherUserId, testReadIds, sentEmails } = offeredTopicHistory
			await verifyEmailAddress(recipientUserId)

			// nobody has connected GitHub yet
			const privateRepositoryPageFields = { repositoryAccess: "private", repositoryName: null, offeredInspections: [] }
			for (const userId of [null, otherUserId, recipientUserId]) {
				expect(await findReadNamesBySecret(userId, testReadIds)).toEqual(NO_READ_NAMES)
				expect(await requestTransferPage(userId, testReadIds.offerToken)).toMatchObject(privateRepositoryPageFields)
			}

			// somebody else's access shows nothing, and neither does a failed request to GitHub
			stubInstalledRepositoryReader()
			await seedGitHubGrant(otherUserId)
			expect(await findReadNamesBySecret(otherUserId, testReadIds)).toEqual(NO_READ_NAMES)
			expect(await requestTransferPage(recipientUserId, testReadIds.offerToken)).toMatchObject(
				privateRepositoryPageFields,
			)
			await seedGitHubGrant(recipientUserId)
			stubInstalledRepositoryReader(new Error("GitHub is down"))
			expect(await findReadNamesBySecret(recipientUserId, testReadIds)).toEqual(NO_READ_NAMES)
			expect((await requestTransferPage(recipientUserId, testReadIds.offerToken)).repositoryAccess).toBe("unavailable")

			// with the recipient's own access the page and both lists name the repository, but only to the recipient
			stubInstalledRepositoryReader()
			expect(await findReadNamesBySecret(recipientUserId, testReadIds)).toEqual({
				...NO_READ_NAMES,
				performanceFinding: [TRANSFER_PAGE_ROUTE],
				securityFinding: [TRANSFER_PAGE_ROUTE],
				securityScore: [TRANSFER_PAGE_ROUTE],
				privateRepositoryName: [...READ_NAMES_SHOWING_REPOSITORY, ...READ_NAMES_SHOWING_REPOSITORY],
			})
			expect((await requestTransferPage(recipientUserId, testReadIds.offerToken)).offeredInspections).toMatchObject([
				{ inspectionKind: "performance", isKeptOpen: false },
				{ inspectionKind: "security", isKeptOpen: false },
			])
			expect(await findReadNamesBySecret(null, testReadIds)).toEqual(NO_READ_NAMES)
			expect(JSON.stringify(sentEmails)).not.toMatch(/secret-shop|acme-labs/)
		})
	},
	30_000,
)

isolatedDatabaseTest(
	"a repository that turned private or that GitHub fails to read shows nothing",
	async () => {
		await withOfferedTopicHistory({ isPrivateRepository: false }, async ({ recipientUserId, testReadIds }) => {
			await verifyEmailAddress(recipientUserId)
			for (const [githubVisibility, repositoryAccess] of [
				["private", "private"],
				[new RepositoryReadError("notFound", "Not found"), "private"],
				[new Error("GitHub is down"), "unavailable"],
			] as const) {
				stubGitHubRepositoryReader(githubVisibility)
				for (const userId of [null, recipientUserId]) {
					expect(await findReadNamesBySecret(userId, testReadIds)).toEqual(NO_READ_NAMES)
					expect((await requestTransferPage(userId, testReadIds.offerToken)).repositoryAccess).toBe(repositoryAccess)
				}
			}
		})
	},
	30_000,
)

isolatedDatabaseTest(
	"an ended offer names nothing, and its page leads the new owner to their Inspections",
	async () => {
		await withOfferedTopicHistory(
			{ isPrivateRepository: false },
			async ({ recipientUserId, senderUserId, testReadIds }) => {
				await verifyEmailAddress(recipientUserId)
				const { offerToken } = testReadIds
				expect(await sendOfferAnswer({ offerToken, userId: recipientUserId, offerAnswer: "accept" })).toMatchObject({
					status: 200,
				})
				const endedOfferPageFields = { offerOutcome: "accepted", repositoryName: null, offeredInspections: [] }
				for (const userId of [null, senderUserId]) {
					expect(await requestTransferPage(userId, offerToken)).toMatchObject({
						...endedOfferPageFields,
						ownTopics: [],
					})
				}
				expect(await requestTransferPage(recipientUserId, offerToken)).toMatchObject({
					...endedOfferPageFields,
					ownTopics: [{ inspectionKind: "performance", topicId: testReadIds.topicId }, { inspectionKind: "security" }],
				})

				// an address that names no offer is not found
				for (const unknownToken of ["transfer-unknown", "an-invite-token"]) {
					expect(await requestTransferPage(null, unknownToken)).toEqual({ error: "not found" } as never)
				}
			},
		)
	},
)
