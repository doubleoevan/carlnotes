// the copies of an Inspection's file notes, on a disposable database.
// the tests check what a copy keeps, when the next owner finds the copy and which notes a sweep deletes
import { expect, spyOn } from "bun:test"
import { DAY_MS } from "@carlnotes/contracts/time"
import { db } from "@carlnotes/db"
import { copyFileNotes, deleteLeftoverNoteLinks, hasEveryNoteCopy } from "@carlnotes/db/copyFileNotes"
import { previewFileNotes, retireFileNotes } from "@carlnotes/db/inspectionFileNotes"
import { inspectionFileNoteSources, inspectionFileNotes } from "@carlnotes/db/schema/inspectionFileNotes"
import { inspectionRepositories } from "@carlnotes/db/schema/inspectionRepositories"
import { topics } from "@carlnotes/db/schema/topics"
import {
	isolatedDatabaseTest,
	setUpInspectionRecoveryTests,
} from "@carlnotes/pipeline/inspections/inspectionRecoveryTestFixtures"
import { changeTopicOwner } from "@carlnotes/pipeline/inspections/transferredInspectionTestFixtures"
import { eq, inArray, sql } from "drizzle-orm"
import { saveEditedTopicScheduleAndPause } from "../topic/saveTopicSchedule"
import {
	FIXTURE_GITHUB_REPOSITORY_ID,
	FIXTURE_SNAPSHOT_EXPIRES_AT,
	offerInspections,
	seedFileNotes,
	sendOfferAnswer,
	withOfferedRepository,
} from "./topicTransferTestFixtures"
import { endTransferOffer } from "./transferOfferRows"

setUpInspectionRecoveryTests()

// the notes of an owner with the links that keep them, in the order of their digests
async function loadFileNoteLinks(ownerId: string): Promise<{ id: string; topicId: string; expiresAt: Date }[]> {
	return db
		.select({
			id: inspectionFileNotes.id,
			topicId: inspectionFileNoteSources.topicId,
			expiresAt: inspectionFileNoteSources.expiresAt,
		})
		.from(inspectionFileNotes)
		.innerJoin(inspectionFileNoteSources, eq(inspectionFileNoteSources.noteId, inspectionFileNotes.id))
		.where(eq(inspectionFileNotes.ownerId, ownerId))
		.orderBy(inspectionFileNotes.inputDigest, inspectionFileNoteSources.topicId)
}

// delete the links and the notes that nobody needs, as the worker's sweep does
async function sweepFileNotes(): Promise<void> {
	const now = new Date()
	await deleteLeftoverNoteLinks(now)
	await retireFileNotes(db, { now })
}

// link each note of a Topic to older snapshots too, as every Inspection of a commit does.
// each older link ends a day before the next newer link
async function linkOlderSnapshots(topicId: string, olderSnapshotCount: number): Promise<void> {
	const fileNoteLinkTable = inspectionFileNoteSources
	await db.execute(sql`insert into ${fileNoteLinkTable} (note_id, topic_id, snapshot, expires_at)
		select note_id, topic_id, 'older-files-' || days_sooner, expires_at - days_sooner * interval '1 day'
		from ${fileNoteLinkTable}, generate_series(1, ${olderSnapshotCount}::int) as days_sooner where topic_id = ${topicId}`)
}

// the ids of an owner's notes, also of those without a link
async function loadFileNoteIds(ownerId: string): Promise<string[]> {
	const noteRows = await db
		.select({ id: inspectionFileNotes.id })
		.from(inspectionFileNotes)
		.where(eq(inspectionFileNotes.ownerId, ownerId))
		.orderBy(inspectionFileNotes.inputDigest)
	return noteRows.map(({ id }) => id)
}

isolatedDatabaseTest(
	"a copy keeps the note and its end date, and is found once the Topic changes its owner",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const nextOwnerId = await addUser()
			const topicIds = [topicIdByInspectionKind.performance]
			const inputDigests = await seedFileNotes({ ownerId: senderUserId, topicIds, fileCount: 3 })

			// copy the notes twice, and expect one copy of each note
			const fileNoteCopyOptions = {
				topicIds,
				githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
				formerOwnerId: senderUserId,
				nextOwnerId,
			}
			await copyFileNotes(fileNoteCopyOptions)
			await copyFileNotes(fileNoteCopyOptions)
			const copiedNoteLinks = await loadFileNoteLinks(nextOwnerId)
			expect(copiedNoteLinks).toHaveLength(3)
			expect(new Set(copiedNoteLinks.map(({ expiresAt }) => expiresAt.getTime()))).toEqual(
				new Set([FIXTURE_SNAPSHOT_EXPIRES_AT.getTime()]),
			)

			// another Inspection of the same commit keeps the notes for longer, and so does the next copy
			const laterEnd = new Date(FIXTURE_SNAPSHOT_EXPIRES_AT.getTime() + DAY_MS)
			await db
				.update(inspectionFileNoteSources)
				.set({ expiresAt: laterEnd })
				.where(eq(inspectionFileNoteSources.topicId, topicIdByInspectionKind.performance))

			// the copies still have the earlier end
			await db
				.update(inspectionFileNoteSources)
				.set({ expiresAt: FIXTURE_SNAPSHOT_EXPIRES_AT })
				.where(inArray(inspectionFileNoteSources.noteId, await loadFileNoteIds(nextOwnerId)))

			// the copies count as missing until they are copied again with the later end
			expect(await hasEveryNoteCopy(db, fileNoteCopyOptions)).toBe(false)
			await copyFileNotes(fileNoteCopyOptions)
			expect(await hasEveryNoteCopy(db, fileNoteCopyOptions)).toBe(true)
			expect((await loadFileNoteLinks(nextOwnerId)).map(({ expiresAt }) => expiresAt.getTime())).toEqual(
				Array(3).fill(laterEnd.getTime()),
			)

			// before the takeover only the sender finds the notes, and after it only the next owner
			expect((await previewFileNotes(senderUserId, FIXTURE_GITHUB_REPOSITORY_ID, inputDigests)).size).toBe(3)
			expect((await previewFileNotes(nextOwnerId, FIXTURE_GITHUB_REPOSITORY_ID, inputDigests)).size).toBe(0)
			await changeTopicOwner({ topicId: topicIdByInspectionKind.performance, ownerId: nextOwnerId })
			expect((await previewFileNotes(senderUserId, FIXTURE_GITHUB_REPOSITORY_ID, inputDigests)).size).toBe(0)
			expect(
				(await previewFileNotes(nextOwnerId, FIXTURE_GITHUB_REPOSITORY_ID, inputDigests)).get(inputDigests[1] ?? ""),
			).toBe("note 1")
		})
	},
)

isolatedDatabaseTest(
	"a copy that stops after the second batch goes on with the missing notes",
	async () => {
		await withOfferedRepository(async ({ senderUserId, topicIdByInspectionKind, addUser }) => {
			const nextOwnerId = await addUser()
			const topicIds = [topicIdByInspectionKind.performance]
			await seedFileNotes({ ownerId: senderUserId, topicIds, fileCount: 1_100 })
			const fileNoteCopyOptions = {
				topicIds,
				githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
				formerOwnerId: senderUserId,
				nextOwnerId,
			}

			// stop the process at the third batch
			const runTransaction = db.transaction.bind(db)
			let fileNoteBatchCount = 0

			// the first two batches are written before that
			const transactionSpy = spyOn(db, "transaction").mockImplementation((async (transactionCallback: never) => {
				fileNoteBatchCount += 1
				if (fileNoteBatchCount === 3) {
					throw new Error("The process stopped")
				}
				return runTransaction(transactionCallback)
			}) as never)

			// a thousand copies stay
			await expect(copyFileNotes(fileNoteCopyOptions)).rejects.toThrow("The process stopped")
			const firstFileNoteIds = await loadFileNoteIds(nextOwnerId)
			expect(firstFileNoteIds).toHaveLength(1_000)
			transactionSpy.mockRestore()

			// the next press keeps the first thousand copies and adds the rest
			await copyFileNotes(fileNoteCopyOptions)
			const fileNoteIds = await loadFileNoteIds(nextOwnerId)
			expect(fileNoteIds).toHaveLength(1_100)
			expect(new Set(fileNoteIds).isSupersetOf(new Set(firstFileNoteIds))).toBe(true)
		})
	},
	20_000,
)

isolatedDatabaseTest("a copy is kept as long as its note, with one link for each Topic", async () => {
	await withOfferedRepository(async ({ senderUserId, topicIdByInspectionKind, addUser }) => {
		const nextOwnerId = await addUser()
		const topicId = topicIdByInspectionKind.performance
		const fileNoteCopyOptions = {
			topicIds: [topicId],
			githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
			formerOwnerId: senderUserId,
			nextOwnerId,
		}
		await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 2 })
		await linkOlderSnapshots(topicId, 3)

		// each note of the former owner has four links, and its copy takes the link that ends last
		await copyFileNotes(fileNoteCopyOptions)
		const copiedNoteLinks = await loadFileNoteLinks(nextOwnerId)
		expect(copiedNoteLinks.map(({ expiresAt }) => expiresAt)).toEqual([
			FIXTURE_SNAPSHOT_EXPIRES_AT,
			FIXTURE_SNAPSHOT_EXPIRES_AT,
		])
		expect(await hasEveryNoteCopy(db, fileNoteCopyOptions)).toBe(true)

		// an Inspection that ends after the copy keeps the notes for longer, and the next press copies the later end
		const laterExpiresAt = new Date(FIXTURE_SNAPSHOT_EXPIRES_AT.getTime() + DAY_MS)
		const [firstNoteLink] = await loadFileNoteLinks(senderUserId)
		await db
			.insert(inspectionFileNoteSources)
			.values({ noteId: firstNoteLink?.id ?? "", topicId, snapshot: "newer-files", expiresAt: laterExpiresAt })
		expect(await hasEveryNoteCopy(db, fileNoteCopyOptions)).toBe(false)

		// the copy has the later end
		await copyFileNotes(fileNoteCopyOptions)
		expect(await hasEveryNoteCopy(db, fileNoteCopyOptions)).toBe(true)
		expect((await loadFileNoteLinks(nextOwnerId)).map(({ expiresAt }) => expiresAt)).toContainEqual(laterExpiresAt)
	})
})

isolatedDatabaseTest(
	"a sweep deletes every link of a former owner, in more than one batch",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const nextOwnerId = await addUser()
			const topicId = topicIdByInspectionKind.performance
			await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 1_001 })
			await linkOlderSnapshots(topicId, 9)
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: nextOwnerId },
				inspectionKinds: ["performance"],
			})
			expect((await sendOfferAnswer({ offerToken, userId: nextOwnerId, offerAnswer: "accept" })).status).toBe(200)

			// the sweep deletes the former owner's 10,010 links, and each copy keeps its one link
			expect(await loadFileNoteLinks(senderUserId)).toHaveLength(10_010)
			await sweepFileNotes()
			expect(await loadFileNoteIds(senderUserId)).toEqual([])
			expect(await loadFileNoteLinks(nextOwnerId)).toHaveLength(1_001)
		})
	},
	20_000,
)

isolatedDatabaseTest(
	"one inspection moves while three stay, and the three move later with the same copies",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const nextOwnerId = await addUser()
			const { performance: performanceTopicId, ...laterTopicIdByInspectionKind } = topicIdByInspectionKind
			const laterTopicIds = Object.values(laterTopicIdByInspectionKind)
			const inputDigests = await seedFileNotes({
				ownerId: senderUserId,
				topicIds: [performanceTopicId, ...laterTopicIds],
				fileCount: 2,
			})

			// take one Inspection over.
			// the sweep then deletes the Inspection's links to the former owner's notes, and keeps the notes
			const firstOfferToken = await offerInspections(offeredRepository, {
				recipient: { userId: nextOwnerId },
				inspectionKinds: ["performance"],
			})
			const firstAcceptOfferResponse = await sendOfferAnswer({
				offerToken: firstOfferToken,
				userId: nextOwnerId,
				offerAnswer: "accept",
			})
			expect(firstAcceptOfferResponse.body).toMatchObject({ topics: [{ topicId: performanceTopicId }] })
			await sweepFileNotes()
			expect((await loadFileNoteLinks(senderUserId)).map(({ topicId }) => topicId)).not.toContain(performanceTopicId)
			expect((await previewFileNotes(senderUserId, FIXTURE_GITHUB_REPOSITORY_ID, inputDigests)).size).toBe(2)
			const copiedFileNoteIds = await loadFileNoteIds(nextOwnerId)

			// take the other three Inspections over.
			// the new owner's notes get their links, and the former owner keeps no note
			const laterOfferToken = await offerInspections(offeredRepository, {
				recipient: { userId: nextOwnerId },
				inspectionKinds: ["quality", "upgrades", "security"],
			})
			const laterAcceptOfferResponse = await sendOfferAnswer({
				offerToken: laterOfferToken,
				userId: nextOwnerId,
				offerAnswer: "accept",
			})
			expect(laterAcceptOfferResponse.body).toMatchObject({ topics: laterTopicIds.map((topicId) => ({ topicId })) })
			expect(await loadFileNoteIds(nextOwnerId)).toEqual(copiedFileNoteIds)
			await sweepFileNotes()

			// the former owner needs no note anymore, and every note of the new owner has a link for each of the four kinds
			expect(await loadFileNoteIds(senderUserId)).toEqual([])
			expect(await loadFileNoteLinks(nextOwnerId)).toHaveLength(2 * 4)
		})
	},
)

isolatedDatabaseTest(
	"a sweep deletes the copies of a withdrawn offer, and keeps the copies of an open offer",
	async () => {
		await withOfferedRepository(async (offeredRepository) => {
			const { senderUserId, topicIdByInspectionKind, addUser } = offeredRepository
			const nextOwnerId = await addUser()
			const topicIds = [topicIdByInspectionKind.quality]
			await seedFileNotes({ ownerId: senderUserId, topicIds, fileCount: 2 })

			// copy the file notes for an open offer, as a takeover does that stops right after the copy
			const offerToken = await offerInspections(offeredRepository, {
				recipient: { userId: nextOwnerId },
				inspectionKinds: ["quality"],
			})
			await copyFileNotes({
				topicIds,
				githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
				formerOwnerId: senderUserId,
				nextOwnerId,
			})
			await sweepFileNotes()
			expect(await loadFileNoteIds(nextOwnerId)).toHaveLength(2)

			// end the offer, so that nobody needs the copies anymore
			await endTransferOffer({ offerToken, offerOutcome: "withdrawn" })
			await sweepFileNotes()
			expect(await loadFileNoteIds(nextOwnerId)).toEqual([])
			expect(await loadFileNoteIds(senderUserId)).toHaveLength(2)
		})
	},
)

isolatedDatabaseTest("a copy completes a note that the next owner's own Inspection has only started", async () => {
	await withOfferedRepository(async ({ senderUserId, topicIdByInspectionKind, addUser }) => {
		const nextOwnerId = await addUser()
		const topicIds = [topicIdByInspectionKind.performance]
		const [finishedNoteDigest = "", startedNoteDigest = ""] = await seedFileNotes({
			ownerId: senderUserId,
			topicIds,
			fileCount: 2,
		})

		// the next owner has a finished note about the first file, and an unfinished note about the second file
		const nextOwnerNoteId = crypto.randomUUID()
		const startedNoteId = crypto.randomUUID()
		const nextOwnerNoteFields = {
			ownerId: nextOwnerId,
			githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
			writer: "own-read",
			deadline: new Date(),
		}
		await db.insert(inspectionFileNotes).values([
			{
				...nextOwnerNoteFields,
				id: nextOwnerNoteId,
				inputDigest: finishedNoteDigest,
				payload: {
					id: nextOwnerNoteId,
					owner: nextOwnerId,
					repository: FIXTURE_GITHUB_REPOSITORY_ID,
					digest: finishedNoteDigest,
					note: "own note",
				},
			},
			{ ...nextOwnerNoteFields, id: startedNoteId, inputDigest: startedNoteDigest },
		])

		// both rows stay, and the unfinished note gets the former owner's text
		await copyFileNotes({
			topicIds,
			githubRepositoryId: FIXTURE_GITHUB_REPOSITORY_ID,
			formerOwnerId: senderUserId,
			nextOwnerId,
		})
		await changeTopicOwner({ topicId: topicIdByInspectionKind.performance, ownerId: nextOwnerId })
		expect(new Set(await loadFileNoteIds(nextOwnerId))).toEqual(new Set([nextOwnerNoteId, startedNoteId]))
		expect(
			await previewFileNotes(nextOwnerId, FIXTURE_GITHUB_REPOSITORY_ID, [finishedNoteDigest, startedNoteDigest]),
		).toEqual(
			new Map([
				[finishedNoteDigest, "own note"],
				[startedNoteDigest, "note 1"],
			]),
		)
	})
})

isolatedDatabaseTest("an owner's pause keeps the notes and the files of the last full read", async () => {
	await withOfferedRepository(async ({ senderUserId, topicIdByInspectionKind }) => {
		const topicId = topicIdByInspectionKind.performance
		await seedFileNotes({ ownerId: senderUserId, topicIds: [topicId], fileCount: 2 })

		// pause the Inspection as its owner does, and let a sweep pass
		const [topicRow] = await db.select().from(topics).where(eq(topics.id, topicId))
		if (!topicRow) {
			throw new Error("The fixture has no Topic")
		}
		const { frequency, scheduledTime, scheduledDayOfWeek } = topicRow
		const topicSchedule = { frequency, scheduledTime, scheduledDayOfWeek, scheduleVersion: topicRow.scheduleVersion }
		await db.transaction((transaction) =>
			saveEditedTopicScheduleAndPause(transaction, topicRow, { ...topicSchedule, isSchedulePaused: true }),
		)
		await sweepFileNotes()

		// the notes and the last full read stay for the next Inspection
		expect(await loadFileNoteIds(senderUserId)).toHaveLength(2)
		const [repositoryRow] = await db
			.select({ readBaseline: inspectionRepositories.readBaseline })
			.from(inspectionRepositories)
			.where(eq(inspectionRepositories.topicId, topicId))
		expect(repositoryRow?.readBaseline).toBeTruthy()
	})
})
