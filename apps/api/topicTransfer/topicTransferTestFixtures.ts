// the Inspections of one repository that an admin can hand over, for the tests that run on a disposable database.
// no test sends an email or asks GitHub
import { spyOn } from "bun:test"
import { type InspectionKind, inspectionKinds } from "@carlnotes/contracts/enums"
import type { StoredInspectionReportCard } from "@carlnotes/contracts/inspectionReportCards"
import { DAY_MS } from "@carlnotes/contracts/time"
import type {
	TransferAcceptRefusalResponse,
	TransferAcceptResponse,
	TransferOfferPayload,
} from "@carlnotes/contracts/topicTransfers"
import { db } from "@carlnotes/db"
import { isAllowed } from "@carlnotes/db/authorization"
import { protectedRepository } from "@carlnotes/db/inspectionMetadata"
import { inspectionFileNoteSources, inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { githubRepositoryGrants, inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import { topicTransferOffers } from "@carlnotes/db/schema/topicTransfers"
import { users } from "@carlnotes/db/schema/users"
import * as caches from "@carlnotes/db/statusReadCaches"
import * as store from "@carlnotes/db/store"
import * as pages from "@carlnotes/db/visitorPageCaches"
import type { EmailMessage } from "@carlnotes/emails/email"
import * as emailModule from "@carlnotes/emails/email"
import * as dashboardRebuild from "@carlnotes/pipeline/dashboardRebuild"
import * as indexNow from "@carlnotes/pipeline/indexNow"
import * as githubRepositoryReader from "@carlnotes/pipeline/inspections/githubRepositoryReader"
import {
	seedInspectionRecoveryFixture,
	updateInspectionRow,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryFixtures"
import * as installedRepositoryReader from "@carlnotes/pipeline/inspections/installedRepositoryReader"
import { RepositoryReadError } from "@carlnotes/pipeline/inspections/repositoryReader"
import { SHOP_REPOSITORY } from "@carlnotes/pipeline/inspections/repositoryReaderTestFixtures"
import { seedFixtureUser } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import * as edgePurge from "@carlnotes/server/edgePurge"
import { saveEnvSettings } from "@carlnotes/server/savedEnvSettings"
import { asc, eq, inArray } from "drizzle-orm"
import { toJsonRequest, toSignedInApp } from "../testSession"
import { createTransferOffer } from "./transferOffers"
import { transferPageRoute } from "./transferPageRoute"

// the address that the app's links start with in these tests
export const TEST_APP_URL = "https://carlnotes.example.com"

// the name of a private repository, which only its readers may see
const PRIVATE_SHOP_REPOSITORY = { githubOwner: "acme-labs", githubName: "secret-shop", defaultBranch: "trunk" }

// GitHub's id of the fixture's repository, and when the snapshot of its file notes expires
export const FIXTURE_GITHUB_REPOSITORY_ID = 42
export const FIXTURE_SNAPSHOT_EXPIRES_AT = new Date(Date.now() + 60 * DAY_MS)

// the admin who owns one Inspection of each kind, the Topics of these Inspections, and a function that adds a person
export type OfferedRepositoryFixture = {
	senderUserId: string
	topicIdByInspectionKind: Record<InspectionKind, string>
	addUser: (userFields?: Partial<typeof users.$inferInsert>) => Promise<string>
	// the emails that the code would have sent, oldest first
	sentEmails: EmailMessage[]
}

/**
 * Returns a graded report card with the given score and one open issue of high severity.
 */
export function toTestReportCard(inspectionScore: number): StoredInspectionReportCard {
	return {
		score: inspectionScore,
		severityCounts: { critical: 0, high: 1, medium: 0, low: 0 },
		fixedCount: 0,
		dismissedCount: 0,
		subjects: [],
	}
}

/**
 * Runs a test with one finished Inspection of each kind, and deletes the test's people after that.
 * Each Inspection read the whole repository one day ago.
 */
export async function withOfferedRepository(
	runTest: (offeredRepository: OfferedRepositoryFixture) => Promise<void>,
): Promise<void> {
	// set a key and the site's address
	const restoreAppUrl = saveEnvSettings(["BETTER_AUTH_URL"])
	Bun.env.ENCRYPTION_KEYS = `1:${Buffer.alloc(32, 7).toString("base64")}`
	Bun.env.BETTER_AUTH_URL = TEST_APP_URL

	// stub every call to the caches, the object storage, IndexNow and GitHub
	spyOn(caches, "clearStatusReads").mockResolvedValue(undefined)
	spyOn(pages, "clearVisitorPagesOfTopic").mockResolvedValue(undefined)
	spyOn(edgePurge, "purgeEdgeCacheTagsWithDeferredRetry").mockResolvedValue(undefined)
	spyOn(store, "listStoredObjectKeys").mockResolvedValue([])
	spyOn(indexNow, "notifyIndexNow").mockResolvedValue(undefined)
	stubGitHubRepositoryReader("public")

	// stub every rebuild of a Dashboard, because a rebuild starts a workflow
	spyOn(dashboardRebuild, "rebuildTopicDashboards").mockResolvedValue(undefined)
	spyOn(dashboardRebuild, "rebuildTopicDashboardsById").mockResolvedValue(undefined)
	spyOn(dashboardRebuild, "rebuildPlatformDashboard").mockResolvedValue(undefined)

	// keep each email instead of sending it
	const sentEmails: EmailMessage[] = []
	const recordSentEmail = async (emailMessage: EmailMessage): Promise<boolean> => {
		sentEmails.push(emailMessage)
		return true
	}
	spyOn(emailModule, "sendEmail").mockImplementation(recordSentEmail)
	spyOn(emailModule, "sendAccountEmail").mockImplementation(recordSentEmail)

	// remember each person, so that the test deletes everybody
	const addedUserIds: string[] = []
	const addUser: OfferedRepositoryFixture["addUser"] = async (userFields) => {
		const addedUserId = await seedFixtureUser({ emailVerified: true, ...userFields })
		addedUserIds.push(addedUserId)
		return addedUserId
	}
	try {
		// add one finished Inspection of each kind, all of the same repository
		const senderUserId = await addUser({ role: "admin" })
		const topicIdByInspectionKind = {} as Record<InspectionKind, string>
		for (const inspectionKind of inspectionKinds) {
			topicIdByInspectionKind[inspectionKind] = await seedFinishedInspection(inspectionKind, senderUserId)
		}

		// run the test, and delete its people even if the test fails
		await runTest({ senderUserId, topicIdByInspectionKind, addUser, sentEmails })
	} finally {
		await db.delete(users).where(inArray(users.id, addedUserIds))
		restoreAppUrl()
	}
}

/**
 * Lists which of some people can open a Topic, as its row is now.
 */
export async function loadTopicReaderIds(topicId: string, userIds: string[]): Promise<string[]> {
	const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
	const canRead = await Promise.all(
		userIds.map(async (userId) => topicRow !== undefined && (await isAllowed(userId, "topic:view", topicRow))),
	)
	return userIds.filter((_, userIndex) => canRead[userIndex])
}

/**
 * Offers Inspections to one person, and returns the offer's token.
 */
export async function offerInspections(
	{ senderUserId, topicIdByInspectionKind }: OfferedRepositoryFixture,
	{
		recipient,
		inspectionKinds: offeredInspectionKinds,
	}: Pick<TransferOfferPayload, "recipient"> & {
		inspectionKinds: InspectionKind[]
	},
): Promise<string> {
	const topicIds = offeredInspectionKinds.map((offeredInspectionKind) => topicIdByInspectionKind[offeredInspectionKind])
	const [topicId = ""] = topicIds
	const offerRefusal = await createTransferOffer({ senderUserId, topicId, offerPayload: { topicIds, recipient } })

	// throw an error if the offer is refused
	if (offerRefusal) {
		throw new Error(`The fixture's offer was refused: ${offerRefusal}`)
	}
	return (await loadOfferRows(topicId)).at(-1)?.token ?? ""
}

/**
 * Accepts or declines an offer as a signed-in person, and returns the status with the body.
 */
export async function sendOfferAnswer({
	offerToken,
	userId,
	offerAnswer,
}: {
	offerToken: string
	userId: string
	offerAnswer: "accept" | "decline"
}): Promise<{ status: number; body: Partial<TransferAcceptResponse & TransferAcceptRefusalResponse> }> {
	const offerAnswerResponse = await toSignedInApp(transferPageRoute, userId).request(
		`/topic-transfers/${offerToken}/${offerAnswer}`,
		toJsonRequest({}),
	)
	return { status: offerAnswerResponse.status, body: (await offerAnswerResponse.json()) as never }
}

/**
 * Stubs the visibility that GitHub reports for the repository, or the error that its read throws.
 */
export function stubGitHubRepositoryReader(githubVisibility: string | Error): void {
	spyOn(githubRepositoryReader, "createGitHubRepositoryReader").mockReturnValue({
		readRepositoryById: async () => {
			if (githubVisibility instanceof Error) {
				throw githubVisibility
			}
			return { ...SHOP_REPOSITORY, visibility: githubVisibility }
		},
	} as never)
}

/**
 * Stubs the reads with a person's own GitHub access. Returns the owner and the grant of each read.
 */
export function stubInstalledRepositoryReader(readError?: Error | "accessLost"): [ownerId: string, grantId: string][] {
	const usedGrants: [ownerId: string, grantId: string][] = []
	spyOn(installedRepositoryReader, "createInstalledReader").mockImplementation(async (ownerId, grantId) => {
		usedGrants.push([ownerId, grantId])

		// the only request that the page and a takeover send to GitHub
		return {
			readRepositoryById: async () => {
				// the real reader also ends an access that GitHub no longer accepts
				if (readError === "accessLost") {
					const revokedGrant = { revokedAt: new Date() }
					await db.update(githubRepositoryGrants).set(revokedGrant).where(eq(githubRepositoryGrants.id, grantId))
					throw new RepositoryReadError("failed", "Repository access changed")
				}

				// any other failure, or the repository
				if (readError) {
					throw readError
				}
				return { ...SHOP_REPOSITORY, visibility: "private" }
			},
		} as never
	})
	return usedGrants
}

/**
 * Connects the CarlNotes GitHub App for a person, and returns the id of their grant.
 */
export async function seedGitHubGrant(ownerId: string, revokedAt: Date | null = null): Promise<string> {
	const [githubGrantRow] = await db
		.insert(githubRepositoryGrants)
		.values({
			ownerId,
			installationId: 7,
			githubUserId: 9,
			githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
			fullName: "acme-labs/secret-shop",
			isPrivate: true,
			revokedAt,
		})
		.returning({ id: githubRepositoryGrants.id })
	return githubGrantRow?.id ?? ""
}

/**
 * Stores a Topic's repository as private, read with its owner's access.
 */
export async function storeAsPrivateRepository({
	topicId,
	githubGrantId,
}: {
	topicId: string
	githubGrantId: string
}): Promise<void> {
	await db
		.update(inspectionRepositories)
		.set({ repositoryVisibility: "private", githubGrantId, ...protectedRepository(PRIVATE_SHOP_REPOSITORY, "private") })
		.where(eq(inspectionRepositories.topicId, topicId))
}

/**
 * Stores a note about each of several files for all the given Topics, and returns the digests of the files.
 */
export async function seedFileNotes({
	ownerId,
	topicIds,
	fileCount,
}: {
	ownerId: string
	topicIds: string[]
	fileCount: number
}): Promise<string[]> {
	const fileNoteRows = Array.from({ length: fileCount }, (_, fileIndex) => {
		const id = crypto.randomUUID()
		const inputDigest = Bun.SHA256.hash(`file ${fileIndex}`, "hex")
		return {
			id,
			ownerId,
			githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
			inputDigest,
			writer: "first-read",
			deadline: new Date(),
			payload: {
				id,
				owner: ownerId,
				repository: FIXTURE_GITHUB_REPOSITORY_ID,
				digest: inputDigest,
				note: `note ${fileIndex}`,
			},
		}
	})

	// link every note to the stored files of each Topic, in one step because a sweep deletes a note without a link
	const snapshotLink = { snapshot: "stored-files", expiresAt: FIXTURE_SNAPSHOT_EXPIRES_AT }
	await db.transaction(async (transaction) => {
		await transaction.insert(inspectionFileNotes).values(fileNoteRows)
		await transaction
			.insert(inspectionFileNoteSources)
			.values(fileNoteRows.flatMap(({ id }) => topicIds.map((topicId) => ({ noteId: id, topicId, ...snapshotLink }))))
	})

	// a copy of a note has the same digest
	return fileNoteRows.map(({ inputDigest }) => inputDigest)
}

/**
 * Returns the offer rows of a Topic, oldest first.
 */
export function loadOfferRows(topicId: string): Promise<(typeof topicTransferOffers.$inferSelect)[]> {
	return db
		.select()
		.from(topicTransferOffers)
		.where(eq(topicTransferOffers.topicId, topicId))
		.orderBy(asc(topicTransferOffers.offeredAt))
}

/**
 * Adds a Topic with one Inspection that ended with a report a day ago, and the files that its full read stored.
 */
export async function seedFinishedInspection(inspectionKind: InspectionKind, ownerId: string): Promise<string> {
	const { topicId, charge } = await seedInspectionRecoveryFixture(inspectionKind, ownerId)
	await updateInspectionRow(charge.inspectionId, {
		status: "succeeded",
		stage: "done",
		emailState: "sent",
		startedAt: new Date(Date.now() - DAY_MS),
		findingsWrittenAt: new Date(Date.now() - DAY_MS),
		reportCard: toTestReportCard(82),
	})
	await db
		.update(inspectionRepositories)
		.set({ readBaseline: {} as never })
		.where(eq(inspectionRepositories.topicId, topicId))
	return topicId
}
