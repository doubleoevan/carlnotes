// a takeover on a disposable database: the rows that move, the rows that stay, and who can read the Topic after that
import { expect, spyOn } from "bun:test"
import { db } from "@carlnotes/db"
import * as clearPagesModule from "@carlnotes/db/clearPages"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { invites } from "@carlnotes/db/schema/invites"
import { podcastFeedTokens } from "@carlnotes/db/schema/podcast"
import { teamTopics } from "@carlnotes/db/schema/teamTopics"
import { subscriptions, topics } from "@carlnotes/db/schema/topics"
import { users } from "@carlnotes/db/schema/users"
import * as emailModule from "@carlnotes/emails/email"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { eligibleFacts, loadJournalScope } from "@carlnotes/pipeline/inspections/repositoryJournalScope"
import * as monitoring from "@carlnotes/server/monitoring"
import { eq, sql } from "drizzle-orm"
import { waitForBackgroundWork } from "../backgroundWork"
import * as podcastFeedTokensModule from "../podcast/podcastFeedTokens"
import { loadTopicPage } from "../topic/topics"
import {
	dumpRowsWithIds,
	FIXTURE_INSPECTION_FINDING_MECHANISM,
	loadInspectionId,
	toChangedTableNames,
	withTopicHistory,
} from "./topicHistoryTestFixtures"
import {
	loadOfferRows,
	loadTopicReaderIds,
	offerInspections,
	seedFileNotes,
	sendOfferAnswer,
	TEST_APP_URL,
	withOfferedRepository,
} from "./topicTransferTestFixtures"

setUpInspectionRecoveryTests()

// the tables that a takeover of an open Topic writes.
// a closed Topic also loses its private podcast addresses
const CHANGED_TABLE_NAMES = [
	"badge_versions",
	"inspection_file_note_sources",
	"inspection_file_notes",
	"invites",
	"repository_takeaways",
	"subscriptions",
	"team_topics",
	"topic_repositories",
	"topic_transfer_offers",
	"topics",
	"user_storage_totals",
]

// the tables of what the former owner paid for and of what people wrote
const HISTORY_TABLE_NAMES = [
	"chat_turns",
	"comments",
	"episodes",
	"inspection_finding_ratings",
	"inspection_findings",
	"inspections",
	"notes",
	"reactions",
	"schedule_changes",
	"spends",
	"topic_posts",
	"topic_videos",
]

// a Topic's row
async function loadTopicRow(topicId: string): Promise<typeof topics.$inferSelect | undefined> {
	const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
	return topicRow
}

// the ids of the people with an active subscription
async function loadSubscriberIds(topicId: string): Promise<string[]> {
	const subscriptionRows = await db.select().from(subscriptions).where(eq(subscriptions.topicId, topicId))
	return subscriptionRows.filter(({ isActive }) => isActive).map(({ subscriberUserId }) => subscriberUserId)
}

isolatedDatabaseTest(
	"an inspection of a public repository moves with its history, and its former owner and followers keep reading",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser, sentEmails } = offeredRepository
			const topicId = topicIdByInspectionKind.performance
			const inspectionId = await loadInspectionId(topicId)
			await withTopicHistory({ topicId, inspectionId, ownerId: senderUserId, addUser }, async (topicHistory) => {
				const { subscriberId, teamMemberId, subscriberTeamId } = topicHistory
				const [nextOwnerId, strangerId] = [await addUser(), await addUser()]

				// store the notes of two files, and offer the Inspection
				await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 2 })
				const offerToken = await offerInspections(offeredRepository, {
					recipient: { userId: nextOwnerId },
					inspectionKinds: ["performance"],
				})

				// take the Inspection over, and compare every row that names the Topic or one of its people
				const rowIds = [topicId, inspectionId, topicHistory.podcastEpisodeId, senderUserId, nextOwnerId, subscriberId]
				const rowsBeforeChange = await dumpRowsWithIds(rowIds)
				const acceptOfferResponse = await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })
				const rowsAfterChange = await dumpRowsWithIds(rowIds)
				expect(acceptOfferResponse).toMatchObject({
					status: 200,
					body: { topics: [{ topicId, inspectionKind: "performance" }] },
				})
				expect(toChangedTableNames({ rowsBeforeChange, rowsAfterChange })).toEqual(CHANGED_TABLE_NAMES)
				expect([...rowsAfterChange.keys()]).toEqual(expect.arrayContaining(HISTORY_TABLE_NAMES))

				// the Topic arrives paused, outside of every Team of the former owner and without a featured place
				expect(await loadTopicRow(topicId)).toMatchObject({
					ownerId: nextOwnerId,
					teamId: null,
					visibility: "invite",
					schedulePausedAt: expect.any(Date),
					scheduleVersion: 1,
					profileOrder: null,
				})
				const teamTopicRows = await db.select().from(teamTopics).where(eq(teamTopics.topicId, topicId))
				expect(teamTopicRows.map(({ teamId }) => teamId)).toEqual([subscriberTeamId])

				// the page says so, because its edit form shows the switch that resumes the schedule only then
				expect(await loadTopicPage(nextOwnerId, topicId)).toMatchObject({ isTopicOwner: true, isSchedulePaused: true })

				// the repository keeps its full read, and no check is due until the new owner resumes the schedule
				const [repositoryRow] = await db
					.select({
						ownerId: inspectionRepositories.ownerId,
						githubGrantId: inspectionRepositories.githubGrantId,
						hasReadBaseline: sql<boolean>`${inspectionRepositories.readBaseline} is not null`,
						isInspectionCheckNeverDue: sql<boolean>`${inspectionRepositories.nextInspectionCheckAt} = 'infinity'`,
					})
					.from(inspectionRepositories)
					.where(eq(inspectionRepositories.topicId, topicId))
				expect(repositoryRow).toEqual({
					ownerId: nextOwnerId,
					githubGrantId: null,
					hasReadBaseline: true,
					isInspectionCheckNeverDue: true,
				})

				// both owners and the follower can open the Topic.
				// a stranger and the member of the Team that the Topic left can't
				const allUserIds = [senderUserId, nextOwnerId, subscriberId, teamMemberId, strangerId]
				expect(await loadTopicReaderIds(topicId, allUserIds)).toEqual([senderUserId, nextOwnerId, subscriberId])
				expect((await loadSubscriberIds(topicId)).toSorted()).toEqual(
					[senderUserId, nextOwnerId, subscriberId].toSorted(),
				)

				// the accepted invites stay, with one for the former owner, and no link lets anybody else in
				const inviteRows = await db.select().from(invites).where(eq(invites.topicId, topicId))
				expect(inviteRows.map(({ invitedUserId }) => invitedUserId).toSorted()).toEqual(
					[senderUserId, subscriberId, null].toSorted(),
				)
				expect(inviteRows.every(({ maxUses, usedCount }) => maxUses === usedCount)).toBe(true)

				// the new owner sees the fact that the Topic showed before.
				// the fact from before its Team stays hidden
				const journalScope = await loadJournalScope(db, topicId)
				const journalFacts = journalScope ? await eligibleFacts(db, journalScope, nextOwnerId) : []
				expect(journalFacts.map(({ identity }) => identity)).toEqual(["1"])

				// one email tells the former owner, without the words of a finding
				const [transferOfferEmail, transferAcceptedEmail, ...otherEmails] = sentEmails
				expect(otherEmails).toEqual([])
				expect(transferOfferEmail?.to).not.toBe(transferAcceptedEmail?.to)
				expect(transferAcceptedEmail?.subject).toContain("took over the inspection of sample/fixture")
				expect(transferAcceptedEmail?.plainTextContent).toContain(`${TEST_APP_URL}/topics/${topicId}`)
				expect(JSON.stringify(sentEmails)).not.toContain(FIXTURE_INSPECTION_FINDING_MECHANISM)
			})
		})
	},
	20_000,
)

isolatedDatabaseTest(
	"a security inspection closes for its former owner, every follower and every Team",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser, sentEmails } = offeredRepository
			const topicId = topicIdByInspectionKind.security
			const inspectionId = await loadInspectionId(topicId)
			await withTopicHistory({ topicId, inspectionId, ownerId: senderUserId, addUser }, async (topicHistory) => {
				// the sender and a member of their Team can read the Inspection before the takeover
				const { subscriberId, teamMemberId } = topicHistory
				const nextOwnerId = await addUser()
				await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 1 })
				const offerToken = await offerInspections(offeredRepository, {
					recipient: { userId: nextOwnerId },
					inspectionKinds: ["security"],
				})
				expect(await loadTopicReaderIds(topicId, [senderUserId, teamMemberId])).toEqual([senderUserId, teamMemberId])

				// take the Inspection over. the history keeps every row here too
				const rowIds = [topicId, inspectionId, senderUserId, nextOwnerId, subscriberId, teamMemberId]
				const rowsBeforeChange = await dumpRowsWithIds(rowIds)
				expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
					status: 200,
				})
				expect(toChangedTableNames({ rowsBeforeChange, rowsAfterChange: await dumpRowsWithIds(rowIds) })).toEqual(
					[...CHANGED_TABLE_NAMES, "episode_feed_tokens"].toSorted(),
				)

				// the new owner is the only reader, although the former owner is an admin
				expect(await loadTopicReaderIds(topicId, [senderUserId, nextOwnerId, subscriberId, teamMemberId])).toEqual([
					nextOwnerId,
				])
				expect(await loadSubscriberIds(topicId)).toEqual([nextOwnerId])
				expect(await loadTopicRow(topicId)).toMatchObject({ visibility: "private", teamId: null })
				for (const accessTable of [invites, teamTopics, podcastFeedTokens]) {
					expect(await db.select().from(accessTable).where(eq(accessTable.topicId, topicId))).toEqual([])
				}

				// the email says that the Inspection is closed, and names neither its grade nor a finding
				const transferAcceptedEmail = sentEmails.at(-1)
				expect(transferAcceptedEmail?.plainTextContent).toContain("You can no longer open it")
				expect(transferAcceptedEmail?.plainTextContent).toContain(`${TEST_APP_URL}/activity`)
				expect(JSON.stringify(sentEmails)).not.toContain(FIXTURE_INSPECTION_FINDING_MECHANISM)
				expect(JSON.stringify(sentEmails)).not.toContain("82%")
			})
		})
	},
	20_000,
)

isolatedDatabaseTest("a new account takes an offer over once it has verified the offered address", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const { topicIdByInspectionKind, addUser } = offeredRepository
		const recipientEmail = `jo-${crypto.randomUUID()}@example.invalid`
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { email: recipientEmail },
			inspectionKinds: ["performance"],
		})

		// sign up with the offered address. an unverified address proves nothing
		const nextOwnerId = await addUser({ email: recipientEmail, emailVerified: false })
		expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toEqual({
			status: 403,
			body: { refusal: "notRecipient" },
		})
		await db.update(users).set({ emailVerified: true }).where(eq(users.id, nextOwnerId))
		expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
			status: 200,
		})

		// the offer names the account from now on
		const [offerRow] = await loadOfferRows(topicIdByInspectionKind.performance)
		expect(offerRow).toMatchObject({ outcome: "accepted", recipientUserId: nextOwnerId, endedAt: expect.any(Date) })
	})
})

isolatedDatabaseTest("a step that fails after a takeover stops no other step and undoes nothing", async () => {
	await withOfferedRepository(async (offeredRepository) => {
		const topicId = offeredRepository.topicIdByInspectionKind.performance
		const nextOwnerId = await offeredRepository.addUser()
		const offerToken = await offerInspections(offeredRepository, {
			recipient: { userId: nextOwnerId },
			inspectionKinds: ["performance"],
		})

		// neither the podcast addresses can be deleted nor the email sent
		const tokenError = new Error("The podcast addresses can't be deleted")
		const emailError = new Error("The email can't be written")
		spyOn(podcastFeedTokensModule, "deleteTopicListenerTokens").mockRejectedValue(tokenError)
		spyOn(emailModule, "sendAccountEmail").mockRejectedValue(emailError)
		const reportErrorSpy = spyOn(monitoring, "reportError").mockReturnValue(undefined)
		const clearPagesSpy = spyOn(clearPagesModule, "clearPages")
		expect(await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).toMatchObject({
			status: 200,
		})
		await waitForBackgroundWork()

		// the Inspection has its new owner, its pages are refreshed, and both failures are reported
		expect(await loadTopicRow(topicId)).toMatchObject({ ownerId: nextOwnerId })
		expect(clearPagesSpy).toHaveBeenCalledWith(
			expect.objectContaining({ profileUserIds: [offeredRepository.senderUserId, nextOwnerId] }),
		)
		expect(reportErrorSpy).toHaveBeenCalledWith(tokenError, "api-route", { step: "finishTransfer" })
		expect(reportErrorSpy).toHaveBeenCalledWith(emailError, "email", { emailKind: "topic-transfer" })
	})
})
